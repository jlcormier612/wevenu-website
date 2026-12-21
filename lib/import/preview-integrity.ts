/**
 * Pre-commit import integrity: unmapped columns, within-file duplicates,
 * and recoverable field validation. Used by the Import wizard preview and
 * mirrored on the server for authoritative skip decisions.
 */
import { classifyImportedClientBooking } from "@/lib/import/client-event-commit";
import { clientEventWithinFileKey } from "@/lib/import/inquiry-identity";
import { importedLeadStatusHold } from "@/lib/import/lead-import";
import { ENTITY_FIELDS, type EntityType, type FieldMapping, type ImportFieldDef } from "@/lib/import/types";
import { parsePackageIncludedItems } from "@/lib/import/package-items";
import { parsePackagePriceInput } from "@/lib/packages/constants";

type CsvRow = Record<string, string>;

export type UnmappedColumnDetail = {
  /** Original spreadsheet heading, or synthetic "Column N" when headerless. */
  header: string;
  /** 1-based column position in the uploaded sheet. */
  position: number;
  /** Up to three non-empty sample values from the column. */
  samples: string[];
  hasData: boolean;
};

export type UnmappedColumnReport = {
  /** Headers not mapped to any import field. */
  headers: string[];
  /** Unmapped headers that have at least one non-empty cell. */
  withData: string[];
  /** Unmapped headers that are empty in every row. */
  empty: string[];
  /** Richer detail for review UI (heading, position, samples). */
  details: UnmappedColumnDetail[];
};

export type ImportRowDisposition =
  | "ready"
  | "skip_required"
  | "skip_within_file_duplicate"
  | "skip_invalid"
  | "hold"
  | "warn_ambiguous_name";

export function importPreviewRowIsHeld(disposition: ImportRowDisposition): boolean {
  return disposition === "hold" || disposition.startsWith("skip_");
}

export type ImportRowPreview = {
  rowNumber: number;
  disposition: ImportRowDisposition;
  message: string | null;
  /** When disposition is within-file duplicate, the earlier row number (1-based). */
  duplicateOfRow: number | null;
};

export type ImportPreviewSummary = {
  readyCount: number;
  skipCount: number;
  warnCount: number;
  rows: ImportRowPreview[];
  unmapped: UnmappedColumnReport;
};

/** Headers referenced by the current mapping (non-null selections). */
export function mappedHeaderSet(mapping: FieldMapping): Set<string> {
  const set = new Set<string>();
  for (const col of Object.values(mapping)) {
    if (col) set.add(col);
  }
  return set;
}

export function analyzeUnmappedColumns(
  headers: string[],
  mapping: FieldMapping,
  rows: CsvRow[],
): UnmappedColumnReport {
  const mapped = mappedHeaderSet(mapping);
  const unmapped = headers.filter((h) => h.trim() && !mapped.has(h));
  const withData: string[] = [];
  const empty: string[] = [];
  const details: UnmappedColumnDetail[] = [];
  for (const header of unmapped) {
    const position = headers.indexOf(header) + 1;
    const samples: string[] = [];
    for (const row of rows) {
      const cell = (row[header] ?? "").trim();
      if (!cell) continue;
      if (!samples.includes(cell)) samples.push(cell);
      if (samples.length >= 3) break;
    }
    const hasData = samples.length > 0;
    if (hasData) withData.push(header);
    else empty.push(header);
    details.push({ header, position: position > 0 ? position : unmapped.indexOf(header) + 1, samples, hasData });
  }
  return { headers: unmapped, withData, empty, details };
}

/**
 * Normalize a calendar date for import. Accepts ISO YYYY-MM-DD and common
 * US M/D/YYYY (or M-D-YYYY). Returns null for blank. Returns { ok:false }
 * when a value is present but not a real calendar date — never invents a day.
 */
export function normalizeImportDate(raw: string):
  | { ok: true; value: string | null }
  | { ok: false; message: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: null };

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (!isRealYmd(y, m, d)) {
      return { ok: false, message: `Not a real calendar date: ${t}` };
    }
    return { ok: true, value: `${y}-${pad2(m)}-${pad2(d)}` };
  }

  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  if (us) {
    const m = Number(us[1]);
    const d = Number(us[2]);
    const y = Number(us[3]);
    if (!isRealYmd(y, m, d)) {
      return { ok: false, message: `Not a real calendar date: ${t}` };
    }
    return { ok: true, value: `${y}-${pad2(m)}-${pad2(d)}` };
  }

  return {
    ok: false,
    message: `Unrecognized date "${t}". Use YYYY-MM-DD or M/D/YYYY.`,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isRealYmd(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Currency / amount: blank → null; valid number → string for downstream; invalid → error. */
export function normalizeImportAmount(raw: string):
  | { ok: true; value: string }
  | { ok: false; message: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: "" };
  const n = parsePackagePriceInput(t);
  if (n == null) return { ok: true, value: "" };
  if (Number.isNaN(n)) {
    return { ok: false, message: `Enter a valid dollar amount (got "${t}").` };
  }
  if (n < 0) {
    return { ok: false, message: "Amount cannot be negative." };
  }
  return { ok: true, value: String(n) };
}

/** Inventory quantity: blank → 0; must be a non-negative integer when present. */
export function normalizeImportQuantity(raw: string):
  | { ok: true; value: string }
  | { ok: false; message: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: "0" };
  if (!/^\d+$/.test(t)) {
    return { ok: false, message: `Quantity must be a whole number (got "${t}").` };
  }
  return { ok: true, value: t };
}

const VENDOR_PRICING_CANONICAL = new Set(["budget", "mid_range", "premium", "luxury"]);

/**
 * Vendor pricing_tier DB check allows only budget|mid_range|premium|luxury.
 * Spreadsheets often use $ / $$ labels — map those; reject unknown values
 * rather than writing an invalid tier (check constraint → opaque import error).
 */
export function normalizeImportVendorPricingTier(raw: string):
  | { ok: true; value: string }
  | { ok: false; message: string } {
  const t = raw.trim();
  if (!t) return { ok: true, value: "" };
  const lower = t.toLowerCase().replace(/\s+/g, "_");
  if (VENDOR_PRICING_CANONICAL.has(lower)) return { ok: true, value: lower };
  const dollars = t.replace(/\s+/g, "");
  if (dollars === "$") return { ok: true, value: "budget" };
  if (dollars === "$$") return { ok: true, value: "mid_range" };
  if (dollars === "$$$") return { ok: true, value: "premium" };
  if (dollars === "$$$$") return { ok: true, value: "luxury" };
  return {
    ok: false,
    message: `Pricing tier must be budget, mid_range, premium, luxury, or $/$$/$$$/$$$$ (got "${t}").`,
  };
}

function val(row: CsvRow, mapping: FieldMapping, key: string): string {
  const col = mapping[key];
  return col ? (row[col] ?? "").trim() : "";
}

/**
 * Normalized email token used inside person+date / inquiry keys.
 * Email alone is not a duplicate. Blank emails never match each other.
 */
export function personEmailWithinFileKey(email: string): string | null {
  const e = email.trim().toLowerCase();
  return e ? `email:${e}` : null;
}

export function personNameKey(firstName: string, lastName: string): string | null {
  const f = firstName.trim().toLowerCase();
  const l = lastName.trim().toLowerCase();
  if (!f || !l) return null;
  return `name:${f}|${l}`;
}

/** Vendors: prefer email; else normalized business name (organizations, not people). */
export function vendorWithinFileKey(businessName: string, email: string): string | null {
  const e = email.trim().toLowerCase();
  if (e) return `email:${e}`;
  const name = businessName.trim().toLowerCase().replace(/\s+/g, " ");
  return name ? `biz:${name}` : null;
}

/** Inventory / packages: normalized name. */
export function catalogNameWithinFileKey(name: string): string | null {
  const n = name.trim().toLowerCase().replace(/\s+/g, " ");
  return n ? `name:${n}` : null;
}

function validateMappedDates(
  entity: EntityType,
  row: CsvRow,
  mapping: FieldMapping,
): string | null {
  const dateKeys =
    entity === "couples"
      ? (["eventDate", "endDate"] as const)
      : entity === "leads"
        ? (["eventDate"] as const)
        : [];
  for (const key of dateKeys) {
    const raw = val(row, mapping, key);
    if (!raw) continue;
    const parsed = normalizeImportDate(raw);
    if (!parsed.ok) return parsed.message;
  }
  return null;
}

function validateMappedAmounts(
  entity: EntityType,
  row: CsvRow,
  mapping: FieldMapping,
): string | null {
  if (entity === "leads") {
    const budgetRaw = val(row, mapping, "estimatedBudget");
    if (budgetRaw) {
      const parsed = normalizeImportAmount(budgetRaw);
      if (!parsed.ok) return parsed.message;
    }
    const guestRaw = val(row, mapping, "guestCount");
    if (guestRaw && !/^\d+$/.test(guestRaw)) {
      return `Guest count must be a whole number (got "${guestRaw}").`;
    }
    return null;
  }
  if (entity === "packages") {
    const raw = val(row, mapping, "basePrice");
    if (raw) {
      const parsed = normalizeImportAmount(raw);
      if (!parsed.ok) return parsed.message;
    }
    const itemsRaw = val(row, mapping, "includedItems");
    if (itemsRaw) {
      const items = parsePackageIncludedItems(itemsRaw);
      if (!items.ok) return items.message;
    }
    return null;
  }
  if (entity === "inventory") {
    const raw = val(row, mapping, "quantity");
    if (!raw) return null;
    const parsed = normalizeImportQuantity(raw);
    return parsed.ok ? null : parsed.message;
  }
  if (entity === "vendors") {
    const raw = val(row, mapping, "pricingTier");
    if (!raw) return null;
    const parsed = normalizeImportVendorPricingTier(raw);
    return parsed.ok ? null : parsed.message;
  }
  if (entity === "couples") {
    const raw = val(row, mapping, "guestCount");
    if (!raw) return null;
    if (!/^\d+$/.test(raw)) {
      return `Guest count must be a whole number (got "${raw}").`;
    }
  }
  return null;
}

/**
 * Classify every row for preview (and for mirroring skip decisions).
 * Does not contact the database — only within-file + local field checks.
 */
export function classifyImportPreview(
  entity: EntityType,
  headers: string[],
  mapping: FieldMapping,
  rows: CsvRow[],
  knownSpaceNames?: readonly string[],
): ImportPreviewSummary {
  const fields: ImportFieldDef[] = ENTITY_FIELDS[entity];
  const requiredKeys = fields.filter((f) => f.required).map((f) => f.key);
  const unmapped = analyzeUnmappedColumns(headers, mapping, rows);

  const personEventSeen = new Map<string, number>();
  const nameSeen = new Map<string, number>();
  const catalogSeen = new Map<string, number>();

  const previews: ImportRowPreview[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNumber = i + 1;

    const missingRequired = requiredKeys.some((k) => !val(row, mapping, k));
    if (missingRequired) {
      const missing = requiredKeys
        .filter((k) => !val(row, mapping, k))
        .map((k) => fields.find((f) => f.key === k)?.label ?? k);
      previews.push({
        rowNumber,
        disposition: "skip_required",
        message: `Missing required: ${missing.join(", ")}`,
        duplicateOfRow: null,
      });
      continue;
    }

    const dateErr = validateMappedDates(entity, row, mapping);
    if (dateErr) {
      previews.push({
        rowNumber,
        disposition: "skip_invalid",
        message: dateErr,
        duplicateOfRow: null,
      });
      continue;
    }

    const amountErr = validateMappedAmounts(entity, row, mapping);
    if (amountErr) {
      previews.push({
        rowNumber,
        disposition: "skip_invalid",
        message: amountErr,
        duplicateOfRow: null,
      });
      continue;
    }

    if (entity === "leads") {
      const statusHold = importedLeadStatusHold(val(row, mapping, "salesStage"));
      if (statusHold) {
        previews.push({
          rowNumber,
          disposition: "hold",
          message: statusHold,
          duplicateOfRow: null,
        });
        continue;
      }
    }
    if (entity === "couples") {
      const dateParsed = normalizeImportDate(val(row, mapping, "eventDate"));
      const classified = classifyImportedClientBooking({
        eventDate: dateParsed.ok ? dateParsed.value : "",
        bookingStatus: val(row, mapping, "bookingStatus"),
        requiresSpace: false,
      });
      if (classified.kind === "hold") {
        previews.push({
          rowNumber,
          disposition: "hold",
          message: classified.message,
          duplicateOfRow: null,
        });
        continue;
      }
      const spaceName = val(row, mapping, "spaceName").trim();
      if (spaceName && knownSpaceNames) {
        const matches = knownSpaceNames.filter((name) => name.trim().toLowerCase() === spaceName.toLowerCase());
        if (matches.length !== 1) {
          previews.push({
            rowNumber,
            disposition: "hold",
            message: matches.length === 0
              ? `No Event Space named "${spaceName}" — add spaces in Calendar & Availability first, or map the space name. Correct the space name and import this row again.`
              : `More than one Event Space is named "${spaceName}" — map a specific space id instead. Correct the space name and import this row again.`,
            duplicateOfRow: null,
          });
          continue;
        }
      }
    }

    // Within-file duplicates — same rules as the commit engines.
    // Clients and Vendors: possible matches stay ready for venue review.
    // Email or date alone is never an automatic skip.
    if (entity === "couples") {
      const email = val(row, mapping, "email");
      const first = val(row, mapping, "firstName");
      const last = val(row, mapping, "lastName");
      const dateParsed = normalizeImportDate(val(row, mapping, "eventDate"));
      const eventDate = dateParsed.ok ? dateParsed.value : "";
      const eventKey = clientEventWithinFileKey(first, last, email, eventDate);
      if (eventKey) {
        const prior = personEventSeen.get(eventKey);
        if (prior != null) {
          previews.push({
            rowNumber,
            disposition: "warn_ambiguous_name",
            message:
              `Same person and event date as row ${prior} — review whether this is the same Event, an additional Event, or a different Client`,
            duplicateOfRow: prior,
          });
          personEventSeen.set(eventKey, rowNumber);
          continue;
        }
        personEventSeen.set(eventKey, rowNumber);
      } else {
        const nk = personNameKey(first, last);
        if (nk) {
          const prior = nameSeen.get(nk);
          if (prior != null) {
            previews.push({
              rowNumber,
              disposition: "warn_ambiguous_name",
              message:
                `Same name as row ${prior}, and neither has an email — review this row; Hello to Cheers will not decide whether they are the same Client`,
              duplicateOfRow: prior,
            });
            nameSeen.set(nk, rowNumber);
            continue;
          }
          nameSeen.set(nk, rowNumber);
        }
      }
    } else if (entity === "leads") {
      const first = val(row, mapping, "firstName");
      const last = val(row, mapping, "lastName");
      const email = val(row, mapping, "email");
      if (!personEmailWithinFileKey(email)) {
        const nk = personNameKey(first, last);
        if (nk) {
          const prior = nameSeen.get(nk);
          if (prior != null) {
            previews.push({
              rowNumber,
              disposition: "warn_ambiguous_name",
              message:
                `Same name as row ${prior}, and neither has an email — review this row; Hello to Cheers will not decide whether they are the same person`,
              duplicateOfRow: prior,
            });
            nameSeen.set(nk, rowNumber);
            continue;
          }
          nameSeen.set(nk, rowNumber);
        }
      }
    } else if (entity === "vendors") {
      const key = vendorWithinFileKey(val(row, mapping, "businessName"), val(row, mapping, "email"));
      if (key) {
        const prior = catalogSeen.get(key);
        if (prior != null) {
          previews.push({
            rowNumber,
            disposition: "warn_ambiguous_name",
            message:
              `Possible match of row ${prior} in this file — review whether this is the same Vendor or a different Vendor`,
            duplicateOfRow: prior,
          });
          catalogSeen.set(key, rowNumber);
          continue;
        }
        catalogSeen.set(key, rowNumber);
      }
    } else if (entity === "inventory" || entity === "packages") {
      const key = catalogNameWithinFileKey(val(row, mapping, "name"));
      if (key) {
        const prior = catalogSeen.get(key);
        if (prior != null) {
          previews.push({
            rowNumber,
            disposition: "skip_within_file_duplicate",
            message: `Duplicate of row ${prior} in this file (same name) — will be skipped`,
            duplicateOfRow: prior,
          });
          continue;
        }
        catalogSeen.set(key, rowNumber);
      }
    }

    previews.push({
      rowNumber,
      disposition: "ready",
      message: null,
      duplicateOfRow: null,
    });
  }

  // Re-classify: warn_ambiguous_name rows are importable
  let readyCount = 0;
  let skipCount = 0;
  let warnCount = 0;
  for (const p of previews) {
    if (p.disposition === "ready") readyCount++;
    else if (p.disposition === "warn_ambiguous_name") {
      readyCount++;
      warnCount++;
    } else {
      skipCount++;
    }
  }

  return { readyCount, skipCount, warnCount, rows: previews, unmapped };
}

/** Apply date/amount normalization onto mapped string fields before commit. */
export function normalizeMappedRowValues(
  entity: EntityType,
  row: CsvRow,
  mapping: FieldMapping,
): { ok: true; values: Record<string, string> } | { ok: false; message: string } {
  const values: Record<string, string> = {};
  const dateKeys =
    entity === "couples"
      ? ["eventDate", "endDate"]
      : entity === "leads"
        ? ["eventDate"]
        : [];
  for (const key of dateKeys) {
    const raw = val(row, mapping, key);
    const parsed = normalizeImportDate(raw);
    if (!parsed.ok) return parsed;
    values[key] = parsed.value ?? "";
  }
  if (entity === "leads") {
    const parsed = normalizeImportAmount(val(row, mapping, "estimatedBudget"));
    if (!parsed.ok) return parsed;
    values.estimatedBudget = parsed.value;
  }
  if (entity === "packages") {
    const parsed = normalizeImportAmount(val(row, mapping, "basePrice"));
    if (!parsed.ok) return parsed;
    values.basePrice = parsed.value;
  }
  if (entity === "inventory") {
    const parsed = normalizeImportQuantity(val(row, mapping, "quantity"));
    if (!parsed.ok) return parsed;
    values.quantity = parsed.value;
  }
  return { ok: true, values };
}
