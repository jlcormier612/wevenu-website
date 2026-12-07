/**
 * Internal Sales CRM prospect-list import.
 * Identity uses normalizeEmail / normalizeVenueName and the compatible-email
 * rule from findExisting. This module does not email, enroll, or merge.
 */
import { normalizeEmail, normalizeVenueName, splitPersonName } from "./normalize";
import { insertProspectRelationship } from "./service";
import { loadLiveStore, withLiveStore } from "./store";
import type { Relationship } from "./types";

export const PROSPECT_IMPORT_MAX_ROWS = 500;
export const PROSPECT_IMPORT_MAX_BYTES = 2_000_000;
export const PROSPECT_IMPORT_MAX_CELL = 10_000;

export const PROSPECT_FIELDS = [
  "venueName",
  "contactName",
  "firstName",
  "lastName",
  "email",
  "phone",
  "website",
  "city",
  "state",
  "source",
  "notes",
] as const;

export type ProspectField = (typeof PROSPECT_FIELDS)[number];
export type ProspectMapping = Partial<Record<ProspectField, string | null>>;
export type ProspectDecision = "import" | "skip" | "import_separate";

export type ProspectMatchReason =
  | "exact_email_and_venue"
  | "already_imported"
  | "duplicate_in_file"
  | "same_venue"
  | "same_email_different_venue";

export type ProspectMatch = {
  origin: "existing" | "file";
  reason: ProspectMatchReason;
  relationshipId?: string;
  fileIndex?: number;
  venueName: string;
  city: string;
  state: string;
  contactName: string;
  email: string;
  phone: string;
  status?: string;
  salesStage?: string;
  emailsCompatible: boolean;
};

export type ProspectRowKind = "new" | "exact" | "potential" | "invalid";

export type ClassifiedProspectRow = {
  index: number;
  values: {
    venueName: string;
    contactName: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    website: string;
    city: string;
    state: string;
    source: string;
    notes: string;
  };
  kind: ProspectRowKind;
  issues: string[];
  matches: ProspectMatch[];
  defaultDecision: ProspectDecision;
  decisionLocked: boolean;
  allowedDecisions: ProspectDecision[];
  fingerprint: string;
};

export type ProspectPreview = {
  headers: string[];
  suggestedMapping: ProspectMapping;
  mapping: ProspectMapping;
  rowCount: number;
  rows: ClassifiedProspectRow[];
};

export type ProspectCommitRow = {
  venueName?: string;
  contactName?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  website?: string;
  city?: string;
  state?: string;
  source?: string;
  notes?: string;
  decision?: ProspectDecision;
};

export type ProspectCommitSummary = {
  imported: number;
  skippedExact: number;
  skippedReview: number;
  invalid: number;
  created: Array<{ id: string; venueName: string; email: string }>;
};

export class ProspectImportError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ProspectImportError";
    this.status = status;
  }
}

const FIELD_ALIASES: Record<ProspectField, string[]> = {
  venueName: [
    "venue name",
    "venue",
    "organization",
    "organisation",
    "company name",
    "company",
    "business name",
    "account name",
    "account",
    "property",
  ],
  contactName: [
    "contact name",
    "contact",
    "owner name",
    "owner",
    "full name",
    "name",
  ],
  firstName: ["first name", "firstname", "given name"],
  lastName: ["last name", "lastname", "surname"],
  email: ["email", "e-mail", "email address", "contact email"],
  phone: ["phone", "phone number", "telephone", "mobile", "cell"],
  website: ["website", "web site", "url", "web"],
  city: ["city", "town"],
  state: ["state", "st", "province"],
  source: ["source", "referral source", "referral", "lead source", "how heard"],
  notes: ["notes", "note", "comments", "comment"],
};

type NormalizedProspect = ClassifiedProspectRow["values"] & {
  venueKey: string;
  issues: string[];
  fingerprint: string;
};

export type ExistingProspect = {
  id: string;
  venueName: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  city: string;
  state: string;
  status: string;
  salesStage: string;
};

/** Emails are compatible when either side is empty or both normalize equal. */
export function emailsCompatible(left: string, right: string): boolean {
  return !left || !right || left === right;
}

export function prospectFingerprint(parts: {
  venueKey: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  city: string;
  state: string;
}): string {
  return [
    parts.venueKey,
    parts.email,
    parts.firstName.trim().toLowerCase(),
    parts.lastName.trim().toLowerCase(),
    parts.phone.trim().toLowerCase(),
    parts.city.trim().toLowerCase(),
    parts.state.trim().toLowerCase(),
  ].join("|");
}

function headerKey(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, " ")
    .replace(/\s+/g, " ");
}

function clean(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

function normalizeState(value: string): string {
  const trimmed = clean(value, 40);
  return trimmed.length === 2 ? trimmed.toUpperCase() : trimmed;
}

function normalizePhone(value: string): string {
  return clean(value, 40).replace(/\s+/g, " ");
}

export function isPlausibleEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function suggestProspectMapping(headers: string[]): ProspectMapping {
  const mapping: ProspectMapping = {};
  const used = new Set<number>();
  for (const field of PROSPECT_FIELDS) {
    const aliases = FIELD_ALIASES[field];
    let found: string | null = null;
    for (const alias of aliases) {
      const index = headers.findIndex(
        (header, i) => !used.has(i) && headerKey(header) === alias,
      );
      if (index >= 0) {
        used.add(index);
        found = headers[index] ?? null;
        break;
      }
    }
    mapping[field] = found;
  }
  return mapping;
}

export function parseProspectCsv(text: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const source = text.replace(/^\uFEFF/, "");
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i] ?? "";
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      matrix.push(row);
      row = [];
      continue;
    }
    cell += char;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((cells) => cells.some((value) => value.trim()));
  if (nonEmpty.length === 0) {
    throw new ProspectImportError("The file has no header row.");
  }
  const [headerCells, ...data] = nonEmpty;
  const headers = uniqueHeaders(headerCells ?? []);
  if (headers.length === 0) {
    throw new ProspectImportError("The file has no column headings.");
  }
  if (data.length > PROSPECT_IMPORT_MAX_ROWS) {
    throw new ProspectImportError(
      `This file has ${data.length} rows. The maximum is ${PROSPECT_IMPORT_MAX_ROWS}.`,
    );
  }
  const rows = data.map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = (cells[index] ?? "").slice(0, PROSPECT_IMPORT_MAX_CELL);
    });
    return record;
  });
  return { headers, rows };
}

function uniqueHeaders(cells: string[]): string[] {
  const seen = new Map<string, number>();
  const headers: string[] = [];
  for (const cell of cells) {
    const base = cell.trim().slice(0, 200);
    if (!base) continue;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    headers.push(count === 0 ? base : `${base} (${count + 1})`);
  }
  return headers;
}

function applyMapping(
  record: Record<string, string>,
  mapping: ProspectMapping,
): Record<ProspectField, string> {
  const out = {} as Record<ProspectField, string>;
  for (const field of PROSPECT_FIELDS) {
    const header = mapping[field];
    out[field] = header && header in record ? record[header] ?? "" : "";
  }
  return out;
}

function normalizeMapped(raw: Record<ProspectField, string>): NormalizedProspect {
  const venueName = clean(raw.venueName, 200);
  const contactName = clean(raw.contactName, 120);
  let firstName = clean(raw.firstName, 80);
  let lastName = clean(raw.lastName, 80);
  if (!firstName && !lastName && contactName) {
    const split = splitPersonName(contactName);
    firstName = split.firstName;
    lastName = split.lastName;
  }
  const emailRaw = clean(raw.email, 200);
  const email = normalizeEmail(emailRaw);
  const issues: string[] = [];
  if (!venueName) issues.push("Venue name is required.");
  if (email && !isPlausibleEmail(email)) issues.push("Email is not a valid address.");
  const city = clean(raw.city, 80);
  const state = normalizeState(raw.state);
  const phone = normalizePhone(raw.phone);
  const venueKey = normalizeVenueName(venueName);
  return {
    venueName,
    contactName,
    firstName,
    lastName,
    email: email && isPlausibleEmail(email) ? email : email,
    phone,
    website: clean(raw.website, 300),
    city,
    state,
    source: clean(raw.source, 200),
    notes: clean(raw.notes, 4000),
    venueKey,
    issues,
    fingerprint: prospectFingerprint({
      venueKey,
      email: email && isPlausibleEmail(email) ? email : "",
      firstName,
      lastName,
      phone,
      city,
      state,
    }),
  };
}

function contactLabel(firstName: string, lastName: string, fallback = ""): string {
  return [firstName, lastName].filter(Boolean).join(" ") || fallback;
}

function relationshipToExisting(relationship: Relationship): ExistingProspect {
  return {
    id: relationship.id,
    venueName: relationship.venue.name,
    email: normalizeEmail(relationship.owner.email),
    firstName: relationship.owner.firstName || "",
    lastName: relationship.owner.lastName || "",
    phone: relationship.owner.phone || "",
    city: relationship.venue.city || "",
    state: relationship.venue.state || "",
    status: relationship.status,
    salesStage: relationship.salesStage || "",
  };
}

function matchFromExisting(
  existing: ExistingProspect,
  reason: ProspectMatchReason,
  incomingEmail: string,
): ProspectMatch {
  return {
    origin: "existing",
    reason,
    relationshipId: existing.id,
    venueName: existing.venueName,
    city: existing.city,
    state: existing.state,
    contactName: contactLabel(existing.firstName, existing.lastName),
    email: existing.email,
    phone: existing.phone,
    status: existing.status,
    salesStage: existing.salesStage,
    emailsCompatible: emailsCompatible(incomingEmail, existing.email),
  };
}

function classifyNormalized(
  row: NormalizedProspect,
  index: number,
  existing: ExistingProspect[],
  prior: Array<{ index: number; row: NormalizedProspect }>,
  importedFingerprints: Set<string>,
): ClassifiedProspectRow {
  const values = {
    venueName: row.venueName,
    contactName: row.contactName,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    phone: row.phone,
    website: row.website,
    city: row.city,
    state: row.state,
    source: row.source,
    notes: row.notes,
  };
  const matches: ProspectMatch[] = [];
  if (row.issues.length > 0) {
    return {
      index,
      values,
      kind: "invalid",
      issues: row.issues,
      matches,
      defaultDecision: "skip",
      decisionLocked: true,
      allowedDecisions: ["skip"],
      fingerprint: row.fingerprint,
    };
  }

  const email = isPlausibleEmail(row.email) ? row.email : "";
  for (const candidate of existing) {
    const candidateEmail = normalizeEmail(candidate.email);
    const sameVenue = normalizeVenueName(candidate.venueName) === row.venueKey;
    const sameEmail = Boolean(email && candidateEmail && candidateEmail === email);
    if (sameEmail && sameVenue) {
      matches.push(matchFromExisting(candidate, "exact_email_and_venue", email));
    }
  }
  if (importedFingerprints.has(row.fingerprint)) {
    matches.push({
      origin: "existing",
      reason: "already_imported",
      venueName: row.venueName,
      city: row.city,
      state: row.state,
      contactName: contactLabel(row.firstName, row.lastName, row.contactName),
      email,
      phone: row.phone,
      emailsCompatible: true,
    });
  }
  for (const earlier of prior) {
    if (earlier.row.fingerprint !== row.fingerprint) continue;
    matches.push({
      origin: "file",
      reason: "duplicate_in_file",
      fileIndex: earlier.index,
      venueName: earlier.row.venueName,
      city: earlier.row.city,
      state: earlier.row.state,
      contactName: contactLabel(
        earlier.row.firstName,
        earlier.row.lastName,
        earlier.row.contactName,
      ),
      email: earlier.row.email,
      phone: earlier.row.phone,
      emailsCompatible: true,
    });
  }

  const exact = matches.some(
    (match) =>
      match.reason === "exact_email_and_venue" ||
      match.reason === "already_imported" ||
      match.reason === "duplicate_in_file",
  );
  if (!exact) {
    for (const candidate of existing) {
      const candidateEmail = normalizeEmail(candidate.email);
      const sameVenue = normalizeVenueName(candidate.venueName) === row.venueKey;
      const sameEmail = Boolean(email && candidateEmail && candidateEmail === email);
      if (sameVenue && !(sameEmail && email)) {
        matches.push(matchFromExisting(candidate, "same_venue", email));
      } else if (sameEmail && !sameVenue) {
        matches.push(
          matchFromExisting(candidate, "same_email_different_venue", email),
        );
      }
    }
    for (const earlier of prior) {
      if (earlier.row.fingerprint === row.fingerprint) continue;
      const earlierEmail = isPlausibleEmail(earlier.row.email) ? earlier.row.email : "";
      const sameVenue = earlier.row.venueKey === row.venueKey;
      const sameEmail = Boolean(email && earlierEmail && earlierEmail === email);
      if (sameVenue) {
        matches.push({
          origin: "file",
          reason: "same_venue",
          fileIndex: earlier.index,
          venueName: earlier.row.venueName,
          city: earlier.row.city,
          state: earlier.row.state,
          contactName: contactLabel(
            earlier.row.firstName,
            earlier.row.lastName,
            earlier.row.contactName,
          ),
          email: earlierEmail,
          phone: earlier.row.phone,
          emailsCompatible: emailsCompatible(email, earlierEmail),
        });
      } else if (sameEmail) {
        matches.push({
          origin: "file",
          reason: "same_email_different_venue",
          fileIndex: earlier.index,
          venueName: earlier.row.venueName,
          city: earlier.row.city,
          state: earlier.row.state,
          contactName: contactLabel(
            earlier.row.firstName,
            earlier.row.lastName,
            earlier.row.contactName,
          ),
          email: earlierEmail,
          phone: earlier.row.phone,
          emailsCompatible: false,
        });
      }
    }
  }

  const potential = matches.some(
    (match) =>
      match.reason === "same_venue" || match.reason === "same_email_different_venue",
  );
  if (exact) {
    return {
      index,
      values: { ...values, email },
      kind: "exact",
      issues: [],
      matches,
      defaultDecision: "skip",
      decisionLocked: true,
      allowedDecisions: ["skip"],
      fingerprint: row.fingerprint,
    };
  }
  if (potential) {
    return {
      index,
      values: { ...values, email },
      kind: "potential",
      issues: [],
      matches,
      defaultDecision: "skip",
      decisionLocked: false,
      allowedDecisions: ["skip", "import_separate"],
      fingerprint: row.fingerprint,
    };
  }
  return {
    index,
    values: { ...values, email },
    kind: "new",
    issues: [],
    matches,
    defaultDecision: "import",
    decisionLocked: false,
    allowedDecisions: ["import", "skip"],
    fingerprint: row.fingerprint,
  };
}

export function previewProspectRows(input: {
  headers: string[];
  rows: Record<string, string>[];
  mapping?: ProspectMapping | null;
  existing?: ExistingProspect[];
  importedFingerprints?: string[];
}): ProspectPreview {
  if (input.rows.length > PROSPECT_IMPORT_MAX_ROWS) {
    throw new ProspectImportError(
      `This file has ${input.rows.length} rows. The maximum is ${PROSPECT_IMPORT_MAX_ROWS}.`,
    );
  }
  const suggestedMapping = suggestProspectMapping(input.headers);
  const mapping = { ...suggestedMapping, ...(input.mapping ?? {}) };
  for (const field of PROSPECT_FIELDS) {
    const header = mapping[field];
    if (header && !input.headers.includes(header)) mapping[field] = null;
  }
  const existing = input.existing ?? [];
  const fingerprints = new Set(input.importedFingerprints ?? []);
  const prior: Array<{ index: number; row: NormalizedProspect }> = [];
  const rows = input.rows.map((record, index) => {
    const normalized = normalizeMapped(applyMapping(record, mapping));
    const classified = classifyNormalized(
      normalized,
      index,
      existing,
      prior,
      fingerprints,
    );
    if (normalized.issues.length === 0) prior.push({ index, row: normalized });
    return classified;
  });
  return {
    headers: input.headers,
    suggestedMapping,
    mapping,
    rowCount: rows.length,
    rows,
  };
}

function resolveCreate(
  kind: ProspectRowKind,
  decision: ProspectDecision | undefined,
): boolean {
  if (kind === "invalid" || kind === "exact") return false;
  if (kind === "potential") return decision === "import_separate";
  return decision !== "skip";
}

export function importedFingerprintsFromStore(
  events: Array<{ meta?: Record<string, string | number | boolean | null> }>,
): string[] {
  const out: string[] = [];
  for (const event of events) {
    if (event.meta?.source !== "prospect_import") continue;
    const fingerprint = event.meta.importFingerprint;
    if (typeof fingerprint === "string" && fingerprint) out.push(fingerprint);
  }
  return out;
}

export async function previewProspectImportFromStore(input: {
  headers: string[];
  rows: Record<string, string>[];
  mapping?: ProspectMapping | null;
}): Promise<ProspectPreview> {
  const store = await loadLiveStore();
  return previewProspectRows({
    ...input,
    existing: store.relationships.map(relationshipToExisting),
    importedFingerprints: importedFingerprintsFromStore(store.timelineEvents),
  });
}

export async function commitProspectImport(input: {
  rows: ProspectCommitRow[];
  actorId?: string;
}): Promise<ProspectCommitSummary> {
  if (!Array.isArray(input.rows)) {
    throw new ProspectImportError("rows required");
  }
  if (input.rows.length > PROSPECT_IMPORT_MAX_ROWS) {
    throw new ProspectImportError(
      `This file has ${input.rows.length} rows. The maximum is ${PROSPECT_IMPORT_MAX_ROWS}.`,
    );
  }

  const { result } = await withLiveStore((store) => {
    const summary: ProspectCommitSummary = {
      imported: 0,
      skippedExact: 0,
      skippedReview: 0,
      invalid: 0,
      created: [],
    };
    const communicationsBefore = store.communications.length;
    const notificationsBefore = store.notifications.length;
    const tasksBefore = store.tasks.length;
    const existingIds = new Set(store.relationships.map((row) => row.id));
    const snapshots = new Map(
      store.relationships.map((row) => [row.id, JSON.stringify(row)]),
    );
    const fingerprints = new Set(importedFingerprintsFromStore(store.timelineEvents));
    const prior: Array<{ index: number; row: NormalizedProspect }> = [];

    for (const [index, raw] of input.rows.entries()) {
      const normalized = normalizeMapped({
        venueName: raw.venueName ?? "",
        contactName: raw.contactName ?? "",
        firstName: raw.firstName ?? "",
        lastName: raw.lastName ?? "",
        email: raw.email ?? "",
        phone: raw.phone ?? "",
        website: raw.website ?? "",
        city: raw.city ?? "",
        state: raw.state ?? "",
        source: raw.source ?? "",
        notes: raw.notes ?? "",
      });
      const classified = classifyNormalized(
        normalized,
        index,
        store.relationships.map(relationshipToExisting),
        prior,
        fingerprints,
      );
      if (normalized.issues.length === 0) prior.push({ index, row: normalized });
      const create = resolveCreate(classified.kind, raw.decision);
      if (!create) {
        if (classified.kind === "invalid") summary.invalid += 1;
        else if (classified.kind === "exact") summary.skippedExact += 1;
        else summary.skippedReview += 1;
        continue;
      }
      const email = isPlausibleEmail(normalized.email) ? normalized.email : "";
      const relationship = insertProspectRelationship(
        store,
        {
          venueName: normalized.venueName,
          email,
          firstName: normalized.firstName,
          lastName: normalized.lastName,
          phone: normalized.phone,
          city: normalized.city,
          state: normalized.state,
          website: normalized.website,
          referralSource: normalized.source || undefined,
          notes: normalized.notes,
          importFingerprint: normalized.fingerprint,
          assignedTeamMemberId: input.actorId,
        },
        new Date().toISOString(),
        input.actorId,
      );
      fingerprints.add(normalized.fingerprint);
      summary.imported += 1;
      summary.created.push({
        id: relationship.id,
        venueName: relationship.venue.name,
        email: relationship.owner.email,
      });
    }

    for (const id of existingIds) {
      const row = store.relationships.find((candidate) => candidate.id === id);
      if (!row || JSON.stringify(row) !== snapshots.get(id)) {
        throw new Error("Prospect import changed an existing relationship.");
      }
    }
    if (
      store.communications.length !== communicationsBefore ||
      store.notifications.length !== notificationsBefore ||
      store.tasks.length !== tasksBefore
    ) {
      throw new Error("Prospect import wrote outreach or tasks.");
    }
    return summary;
  });

  return result;
}
