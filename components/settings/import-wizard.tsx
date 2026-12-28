"use client";

import * as React from "react";
import { useTransition } from "react";
import Papa from "papaparse";
import { Upload, ChevronRight, ChevronLeft, Check, AlertCircle, FileText, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  ENTITY_FIELDS,
  type EntityType, type FieldMapping, type ImportResult,
} from "@/lib/import/types";
import {
  countedEntityLabel,
  personImportConfirmLabel,
  summarizePersonImportPlan,
  type PersonMatchAction,
} from "@/lib/import/match-policy";
import { looksTabular } from "@/lib/import/tabular";
import {
  buildTemplateCsv, getSampleValue, looksLikeHeaderRow, isSyntheticColumnHeaders,
  rowToClientInput, rowToLeadInput, rowToVendorInput, rowToInventoryInput, rowToPackageInput,
  loadSavedMapping, saveMapping, suggestHeaderMapping,
} from "@/lib/import/utils";
import { classifyImportPreview, importPreviewRowIsHeld } from "@/lib/import/preview-integrity";
import { BYB_IMPORT_LANDING_NOTE } from "@/lib/setup-hub/bring-your-business-journey";
import { signalLabel, type DuplicateSignal } from "@/lib/leads/duplicate-detection";
import {
  importCouplesAction, importLeadsAction, importVendorsAction, importInventoryAction, importPackagesAction,
  parseImportFileAction, parseImportTextAction, proposeFieldMappingAction, previewPersonMatchesAction,
  type PersonMatchPreviewRow,
} from "@/app/(app)/settings/import/actions";
import {
  importCouplesForVenueAction, importLeadsForVenueAction, importVendorsForVenueAction,
  importInventoryForVenueAction, importPackagesForVenueAction,
} from "@/app/admin/onboarding/import-actions";

type CsvRow = Record<string, string>;

const ENTITY_META: Record<
  EntityType,
  {
    label: string;
    /** Short phrase after “Importing …” on the upload step */
    importingLabel: string;
    /** Phrase after “Download a template CSV for …” */
    templateLabel: string;
    resultPath: string;
    description: string;
  }
> = {
  couples: {
    label: "Clients",
    importingLabel: "clients and their events",
    templateLabel: "clients and their events",
    resultPath: "/clients",
    description:
      "Import existing clients together with their associated events. This is not the same as standalone events (event records without importing a client relationship here). Upcoming bookings follow your calendar. Past events stay with Clients. A preferred date without a booking belongs on Leads. Import booked-event invoices and signed agreements after the client and event exist.",
  },
  leads: {
    label: "Leads",
    importingLabel: "leads",
    templateLabel: "leads",
    resultPath: "/leads",
    description:
      "Import inquiries who have not booked. Preferred dates, partners, follow-up, and notes stay on the Lead. They do not create a booking or reserve the calendar. Historical imports stay quiet (no automations, new-lead alerts, or scheduled outreach).",
  },
  vendors: {
    label: "Vendors",
    importingLabel: "vendors",
    templateLabel: "vendors",
    resultPath: "/vendors",
    description: "Import your existing vendor contacts and relationships.",
  },
  inventory: {
    label: "Inventory Templates",
    importingLabel: "inventory templates",
    templateLabel: "inventory templates",
    resultPath: "/library/inventory",
    description: "Import your tables, chairs, decor, and other physical inventory.",
  },
  packages: {
    label: "Package Templates",
    importingLabel: "package templates",
    templateLabel: "package templates",
    resultPath: "/packages",
    description:
      "Import package name, description, category, base price, and optional included line items (description|qty|unit). Inventory links are not imported.",
  },
};

const NEXT_STEP: Record<EntityType, { cta: string; href: string; detail: string }> = {
  couples: {
    cta:    "Open All Bookings",
    href:   "/clients",
    detail:
      "Upcoming booked clients appear under All Bookings and Calendar. Past clients appear under Past. A Client import is not complete unless the event was established. Nothing is emailed or invited automatically.",
  },
  leads: {
    cta:    "Review imported leads",
    href:   "/leads",
    detail:
      "Historical imports stay quiet (no automations or outreach). Open Leads to review, then follow up yourself when you're ready.",
  },
  vendors: {
    cta:    "Connect vendors to events",
    href:   "/vendors",
    detail: "Assigned vendors can see their timeline, upload documents, and receive tasks through the Vendor Portal.",
  },
  inventory: {
    cta:    "Add photos and set shapes for Floor Plans",
    href:   "/library/inventory",
    detail: "A photo and the right shape make an item easy to recognize once it's placed on a Floor Plan.",
  },
  packages: {
    cta:    "Review your packages",
    href:   "/packages",
    detail: "Confirm pricing and included items, then packages are ready to add to invoices.",
  },
};

// ── Step 0: Entity selector ───────────────────────────────────────────────────

function StepEntitySelect({
  onSelect,
  datedEventsMessage,
  allowedEntities,
}: {
  onSelect: (e: EntityType) => void;
  datedEventsMessage?: string | null;
  allowedEntities: EntityType[];
}) {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    setReady(true);
  }, []);
  return (
    <div
      className="space-y-4"
      data-testid="byb-entity-select"
      data-hydrated={ready ? "true" : "false"}
    >
      <div>
        <h2 className="text-base font-semibold text-foreground">What are you importing?</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Choose one list type. CSV, Excel, Word, PDF, and pasted text are supported on the next step.
        </p>
      </div>
      {datedEventsMessage ? (
        <p className="text-xs text-amber-800 dark:text-amber-200">
          {datedEventsMessage} Leads can still be imported.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        {allowedEntities.map((e) => (
          <button
            key={e}
            type="button"
            data-testid={`byb-entity-${e}`}
            onClick={() => onSelect(e)}
            className="rounded-xl border border-border bg-card hover:border-primary hover:bg-accent transition-colors p-4 text-left space-y-1 group"
          >
            <p className="text-sm font-semibold text-foreground group-hover:text-primary">{ENTITY_META[e].label}</p>
            <p className="text-xs text-muted-foreground">{ENTITY_META[e].description}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Step 1: Upload ────────────────────────────────────────────────────────────
// Five sources, one destination: headers + rows into the same map → preview
// → import flow. CSV/Excel parse to real columns deterministically. A pasted
// list that already looks columnar parses the same way. Word, PDF, and any
// pasted text that doesn't look columnar all hand off to Luv, which proposes
// structured rows for review — never saved until the coordinator confirms
// them in the steps that follow (Vendor Management — Next Iteration, 2026-07-10).

const ACCEPTED_EXTENSIONS = ".csv,.xlsx,.xls,.docx,.pdf";

function StepUpload({
  entity,
  onParsed,
  onBack,
}: {
  entity: EntityType;
  onParsed: (headers: string[], rows: CsvRow[], filename: string, assisted: boolean) => void;
  onBack: () => void;
}) {
  const [dragging, setDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [working, setWorking] = React.useState(false);
  const [pasteReady, setPasteReady] = React.useState(false);
  const pasteRef = React.useRef<HTMLTextAreaElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setPasteReady(true);
  }, []);

  function parseCsv(file: File) {
    Papa.parse<CsvRow>(file, {
      header: true,
      skipEmptyLines: true,
      complete(result) {
        const headers = result.meta.fields ?? [];
        if (headers.length === 0) { setError("CSV has no column headers."); return; }
        if (result.data.length === 0) { setError("CSV has no data rows."); return; }
        onParsed(headers, result.data, file.name, false);
      },
      error(err) { setError(err.message); },
    });
  }

  async function parseViaServer(file: File) {
    setWorking(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const result = await parseImportFileAction(formData, entity);
      if (!result.ok) { setError(result.message); return; }
      onParsed(result.headers, result.rows as CsvRow[], file.name, result.assisted);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read this file.");
    } finally {
      setWorking(false);
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const file = files[0];
    const name = file.name.toLowerCase();
    if (name.endsWith(".csv")) parseCsv(file);
    else if (name.endsWith(".xlsx") || name.endsWith(".xls") || name.endsWith(".docx") || name.endsWith(".pdf")) void parseViaServer(file);
    else setError("That file type isn't supported. Try .csv, .xlsx, .docx, .pdf, or paste your list below.");
  }

  async function submitPastedText(raw: string) {
    const text = raw.trim();
    if (!text) {
      setError("Paste a list first.");
      return;
    }
    setError(null);
    if (looksTabular(text)) {
      const result = Papa.parse<CsvRow>(text, { header: true, skipEmptyLines: true });
      const headers = result.meta.fields ?? [];
      if (headers.length > 0 && result.data.length > 0) {
        onParsed(headers, result.data, "Pasted list", false);
        return;
      }
    }
    // Doesn't look like clean columns — hand off to Luv.
    setWorking(true);
    try {
      const result = await parseImportTextAction(text, entity);
      if (!result.ok) { setError(result.message); return; }
      onParsed(result.headers, result.rows as CsvRow[], "Pasted list", result.assisted);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't process this text.");
    } finally {
      setWorking(false);
    }
  }

  function handlePasteSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fromForm = String(new FormData(event.currentTarget).get("paste") ?? "");
    const fromRef = pasteRef.current?.value ?? "";
    void submitPastedText(fromForm || fromRef);
  }

  function handleDownloadTemplate() {
    const csv = buildTemplateCsv(entity);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `hello-to-cheers-${entity}-template.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">Bring in what you already have</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {entity === "inventory" ? (
            <>
              Upload your existing inventory list or paste it below. We&apos;ll help you match the
              information before anything is added.
            </>
          ) : (
            <>
              Importing{" "}
              <span className="font-medium text-foreground" data-testid="byb-importing-category">
                {ENTITY_META[entity].importingLabel}
              </span>
              . CSV, Excel, Word, PDF, or just paste a list — column names don&apos;t need to match ours,
              you&apos;ll map (or confirm) them on the next step. Nothing is created until you map and
              review.
              {(entity === "leads" || entity === "couples") ? (
                <span className="mt-2 block" data-testid="byb-import-landing-note">
                  {BYB_IMPORT_LANDING_NOTE}
                </span>
              ) : null}
            </>
          )}
        </p>
        <button
          type="button"
          onClick={handleDownloadTemplate}
          className="mt-2 text-xs font-medium text-primary hover:underline"
          data-testid="byb-download-template"
        >
          Download a template CSV for {ENTITY_META[entity].templateLabel}
        </button>
      </div>

      <div
        className={`rounded-xl border-2 border-dashed transition-colors cursor-pointer py-6 sm:py-10 flex flex-col items-center gap-3 ${
          dragging ? "border-primary bg-accent" : "border-border hover:border-muted-foreground"
        } ${working ? "pointer-events-none opacity-60" : ""}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
      >
        <Upload className="h-8 w-8 text-muted-foreground" />
        <div className="text-center">
          <p className="text-sm font-medium text-foreground">{working ? "Reading your file…" : "Drop a file here or click to browse"}</p>
          <p className="text-xs text-muted-foreground mt-1">CSV, Excel (.xlsx), Word (.docx), or PDF</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_EXTENSIONS}
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
      </div>

      <form
        className="space-y-2"
        data-testid="byb-paste-entry"
        data-hydrated={pasteReady ? "true" : "false"}
        onSubmit={handlePasteSubmit}
      >
        <p className="text-sm font-medium text-foreground">Or paste a list</p>
        <p className="text-xs text-muted-foreground">
          Paste a spreadsheet table or a simple list. You will map the columns before anything is added.
        </p>
        <textarea
          ref={pasteRef}
          name="paste"
          rows={5}
          data-testid="byb-paste-textarea"
          placeholder={
            entity === "inventory"
              ? "Item, Quantity\n60-inch Round Table, 20\nChiavari Chair, 150\nCocktail Table, 8"
              : entity === "packages"
                ? 'Paste a table, or a list like "Garden Ceremony Package, 3500, Ceremony arbor"'
                : 'Paste a table, or a list like "Claire Nodate, claire@example.com"'
          }
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <Button
          type="submit"
          size="sm"
          disabled={working || !pasteReady}
          data-testid="byb-use-paste"
          data-hydrated={pasteReady ? "true" : "false"}
        >
          {working ? "Reading…" : "Use this list"}
        </Button>
      </form>

      {error && (
        <div className="flex items-center gap-2 text-destructive text-sm">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="flex justify-start">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Back
        </Button>
      </div>
    </div>
  );
}

// ── Step 2: Map fields ────────────────────────────────────────────────────────

function StepMapFields({
  entity,
  headers,
  rows,
  mapping,
  onChange,
  onNext,
  onBack,
  hasHeaderRow,
  headerRowLikely,
  onToggleHeaderRow,
}: {
  entity: EntityType;
  headers: string[];
  rows: CsvRow[];
  mapping: FieldMapping;
  onChange: (m: FieldMapping) => void;
  onNext: () => void;
  onBack: () => void;
  hasHeaderRow: boolean;
  headerRowLikely: boolean;
  onToggleHeaderRow: (next: boolean) => void;
}) {
  const fields = ENTITY_FIELDS[entity];
  const requiredMapped = fields
    .filter((f) => f.required)
    .every((f) => mapping[f.key]);
  const [suggesting, startSuggest] = useTransition();

  // Real per-column sample values, shown directly in each option — this is
  // what actually lets someone match "Email" to the right column by
  // recognizing "jane@abcflorals.com" rather than guessing "Column 3" vs
  // "Column 4" and checking after the fact. Especially important with no
  // real header row, where the header text itself ("Column 3") carries no
  // information at all.
  const headerSamples = React.useMemo(
    () => Object.fromEntries(headers.map((h) => [h, getSampleValue(rows, h)])),
    [headers, rows],
  );

  const unmappedCount = fields.filter((f) => !mapping[f.key]).length;

  // Migration Center §2.1 item 4 (2026-07-22) — the existing lowercase-
  // similarity auto-match already ran when this file was parsed; this is
  // for whatever it couldn't confidently resolve (an unfamiliar
  // competitor-export header like "Bride/Groom" instead of "First Name").
  // A proposal only: it fills in *unmapped* fields, never overwrites a
  // field the coordinator (or the earlier auto-match) already set.
  function handleSuggest() {
    startSuggest(async () => {
      const result = await proposeFieldMappingAction(headers, entity);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      const next = { ...mapping };
      let filled = 0;
      for (const [key, header] of Object.entries(result.mapping)) {
        if (!next[key] && header) { next[key] = header; filled++; }
      }
      if (filled === 0) {
        toast.info("Luv didn't find any new matches beyond what's already mapped.");
        return;
      }
      onChange(next);
      toast.success(`Luv suggested ${filled} mapping${filled === 1 ? "" : "s"} — review before continuing.`);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">Map your columns</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Match each Hello to Cheers field to a column in your CSV. Required fields are marked with *.
          </p>
        </div>
        {unmappedCount > 0 && (
          <Button type="button" variant="outline" size="sm" onClick={handleSuggest} disabled={suggesting} className="shrink-0">
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            {suggesting ? "Asking Luv…" : "Suggest with Luv"}
          </Button>
        )}
      </div>

      {!headerRowLikely && hasHeaderRow && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            The first row of your file looks like it might be a real record (something that looks like a phone number, email, or date), not column headers — importing as-is would silently skip it. If your file doesn&apos;t have a header row, turn off &quot;First row is headers&quot; below so nothing gets lost.
          </div>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input
          type="checkbox"
          checked={hasHeaderRow}
          onChange={(e) => onToggleHeaderRow(e.target.checked)}
          className="rounded"
        />
        First row of my file is column headers
      </label>

      {!requiredMapped ? (
        <div
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100"
          data-testid="byb-mapping-needs-review"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            We could not match the required columns automatically. Choose{" "}
            {fields.filter((f) => f.required).map((f) => f.label).join(" and ")} before continuing.
            Nothing will be imported until you do — we will not guess or drop those fields.
          </p>
        </div>
      ) : null}

      <div className="rounded-xl border border-border divide-y divide-border">
        {fields.map((field) => {
          const selected = mapping[field.key] ?? "";
          const sample = selected ? getSampleValue(rows, selected) : "";
          return (
            <div key={field.key} className="flex items-center gap-3 px-4 py-3">
              <div className="w-44 shrink-0">
                <span className="text-sm text-foreground">{field.label}</span>
                {field.required && <span className="text-destructive ml-0.5">*</span>}
              </div>
              <select
                className="flex-1 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                value={selected}
                onChange={(e) => onChange({ ...mapping, [field.key]: e.target.value || null })}
              >
                <option value="">— skip this field —</option>
                {headers.map((h) => {
                  const preview = headerSamples[h];
                  return (
                    <option key={h} value={h}>
                      {preview ? `${h} — e.g. "${preview}"` : `${h} (empty)`}
                    </option>
                  );
                })}
              </select>
              {sample && (
                <span className="text-xs text-muted-foreground truncate max-w-[140px]" title={sample}>
                  e.g. {sample}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex justify-between">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <Button size="sm" onClick={onNext} disabled={!requiredMapped}>
          Preview <ChevronRight className="h-4 w-4 ml-1" />
        </Button>
      </div>
    </div>
  );
}

// ── Step 3: Preview ───────────────────────────────────────────────────────────

function StepPreview({
  entity,
  headers,
  rows,
  mapping,
  assisted,
  onImport,
  onBack,
  isPending,
  matchRows,
  matchActions,
  onMatchAction,
  matchReviewReady,
  knownSpaceNames,
}: {
  entity: EntityType;
  headers: string[];
  rows: CsvRow[];
  mapping: FieldMapping;
  assisted: boolean;
  onImport: () => void;
  onBack: () => void;
  isPending: boolean;
  matchRows: PersonMatchPreviewRow[];
  matchActions: Array<PersonMatchAction | null>;
  onMatchAction: (index: number, action: PersonMatchAction) => void;
  matchReviewReady: boolean;
  knownSpaceNames?: readonly string[];
}) {
  const fields = ENTITY_FIELDS[entity];
  const preview = rows.slice(0, 5);
  const summary = classifyImportPreview(entity, headers, mapping, rows, knownSpaceNames);
  const { readyCount, skipCount, warnCount, unmapped } = summary;
  const previewStatuses = summary.rows.slice(0, 5);
  const peopleReview = matchRows.length > 0;
  const leadReview = entity === "leads" && peopleReview;
  const clientReview = entity === "couples" && peopleReview;
  const vendorReview = entity === "vendors" && peopleReview;
  const venueReview = leadReview || clientReview || vendorReview;
  const plan = peopleReview
    ? summarizePersonImportPlan(matchRows.map((row, index) => {
      const previewRow = summary.rows[index];
      const previewSkipped = Boolean(
        previewRow
        && importPreviewRowIsHeld(previewRow.disposition),
      );
      const unresolved = Boolean(row.needsReview) && !row.alreadyImported && !previewSkipped;
      return {
        previewSkipped,
        kind: row.kind,
        action: matchActions[index] ?? (unresolved ? null : row.defaultAction),
        needsReview: unresolved,
        alreadyImported: Boolean(row.alreadyImported),
      };
    }))
    : null;
  const entityNoun = clientReview
    ? "client"
    : vendorReview
      ? "vendor"
      : leadReview
        ? "lead"
        : "record";
  const readyMatchIndexes: number[] = [];
  const heldMatchIndexes: number[] = [];
  const decisionMatchIndexes: number[] = [];
  if (peopleReview) {
    matchRows.forEach((row, index) => {
      const previewRow = summary.rows[index];
      const previewSkipped = Boolean(
        previewRow
        && importPreviewRowIsHeld(previewRow.disposition),
      );
      if (previewSkipped) {
        heldMatchIndexes.push(index);
        return;
      }
      const needsDecision = !row.alreadyImported
        && (Boolean(row.needsReview) || row.kind === "exact" || row.kind === "likely" || Boolean(row.fileMatchRow));
      if (needsDecision) decisionMatchIndexes.push(index);
      else readyMatchIndexes.push(index);
    });
  }
  const confirmLabel = plan
    ? personImportConfirmLabel({
      ...plan,
      skipCount: Math.max(0, plan.skipCount - heldMatchIndexes.length),
      heldCount: plan.heldCount + heldMatchIndexes.length,
    }, ENTITY_META[entity].label)
    : `Import ${countedEntityLabel(readyCount, ENTITY_META[entity].label)}`;
  const confirmDisabled = isPending
    || !matchReviewReady
    || (plan ? plan.createCount + plan.useExistingCount + plan.skipCount === 0 : readyCount === 0);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">{peopleReview ? "Review before adding" : "Preview"}</h2>
        <p className="text-sm text-muted-foreground mt-1" data-testid="byb-import-plan">
          {plan ? (
            <>
              {plan.createCount} ready to import
              {plan.useExistingCount > 0 ? ` · ${plan.useExistingCount} same record` : ""}
              {plan.alreadyImportedCount > 0 ? ` · ${plan.alreadyImportedCount} already imported` : ""}
              {heldMatchIndexes.length > 0 ? ` · ${heldMatchIndexes.length} held` : ""}
              {plan.skipCount - plan.alreadyImportedCount - heldMatchIndexes.length > 0 ? ` · ${plan.skipCount - plan.alreadyImportedCount - heldMatchIndexes.length} skipped` : ""}
              {plan.heldCount > 0 ? ` · ${plan.heldCount} need review` : ""}
            </>
          ) : (
            <>
              {readyCount} of {rows.length} rows are ready to import
              {skipCount > 0 && (
                <span className="text-destructive"> · {skipCount} held or skipped (see notes below)</span>
              )}
              {warnCount > 0 && (
                <span className="text-amber-800 dark:text-amber-200"> · {warnCount} need your attention but will still import</span>
              )}
            </>
          )}
        </p>
        {assisted && (
          <p className="text-xs text-primary mt-1.5 rounded-md bg-primary/5 px-2 py-1 inline-block">
            Luv helped structure this from your document — double-check each row before importing.
          </p>
        )}
      </div>

      {unmapped.headers.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 px-3 py-2.5 space-y-2">
          <p className="text-sm font-medium text-amber-950 dark:text-amber-100">
            {unmapped.withData.length > 0
              ? `${unmapped.withData.length} column${unmapped.withData.length === 1 ? "" : "s"} will not be imported`
              : "Some columns are not mapped"}
          </p>
          <p className="text-xs text-amber-900/90 dark:text-amber-200/90">
            Information in unmapped columns will not be imported into Hello to Cheers. Your original file is unchanged. Go back to mapping if any of these should fill a Hello to Cheers field.
          </p>
          <ul className="space-y-2">
            {(unmapped.details ?? []).filter((d) => d.hasData).map((detail) => {
              const synthetic = /^Column \d+$/i.test(detail.header.trim());
              const title = synthetic
                ? `${detail.header} (${detail.position}${detail.position === 1 ? "st" : detail.position === 2 ? "nd" : detail.position === 3 ? "rd" : "th"} column — no heading in file)`
                : detail.header;
              return (
                <li key={`${detail.position}-${detail.header}`} className="text-xs text-amber-950 dark:text-amber-100">
                  <span className="font-medium">{title}</span>
                  {detail.samples.length > 0 ? (
                    <span className="text-amber-900/90 dark:text-amber-200/90">
                      {" "}· examples: {detail.samples.map((s) => (s.length > 40 ? `${s.slice(0, 37)}…` : s)).join("; ")}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {unmapped.empty.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Empty in every row: {unmapped.empty.join(", ")}
            </p>
          )}
        </div>
      )}

      {entity === "couples" && (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 space-y-1">
          <p className="text-sm font-medium text-foreground">Clients import with their events</p>
          <p className="text-xs text-muted-foreground">
            Each row needs a confirmed event date. A blank space can still import. A space name that does not match one of your Event Spaces is held. Upcoming dates book the calendar using your availability rules. Past dates become historical events and stay Clients. No portal invitations are sent.
          </p>
        </div>
      )}
      {entity === "leads" && (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 space-y-1">
          <p className="text-sm font-medium text-foreground">Preferred dates do not book the calendar</p>
          <p className="text-xs text-muted-foreground">
            A Lead is someone who has not booked, even if they have a preferred date. Booked customers belong in Clients and their events.
          </p>
        </div>
      )}

      {!matchReviewReady ? (
        <p className="text-sm text-muted-foreground" data-testid="byb-match-checking">
          Checking for possible matches in Hello to Cheers…
        </p>
      ) : null}

      {matchReviewReady && matchRows.length > 0 ? (
        <div className="space-y-4" data-testid="byb-match-review">
          {readyMatchIndexes.length > 0 ? (
            <div className="space-y-2" data-testid="byb-ready-import">
              <div>
                <p className="text-sm font-medium text-foreground">
                  {venueReview ? `Ready to import · New ${entityNoun}s` : "Ready to import"}
                </p>
                <p className="text-xs text-muted-foreground">
                  No matching record found. These will create new {entityNoun}s. You can still exclude any row.
                </p>
              </div>
              <ul className="space-y-2">
                {readyMatchIndexes.map((index) => {
                  const row = matchRows[index]!;
                  const previewRow = summary.rows[index];
                  const previewSkipped = Boolean(
                    previewRow
                    && importPreviewRowIsHeld(previewRow.disposition),
                  );
                  const action = matchActions[index] ?? (previewSkipped || row.alreadyImported ? "skip" : row.defaultAction ?? "create_new");
                  return (
                    <li key={row.row} className="space-y-2 rounded-md border border-border bg-card px-3 py-2.5" data-testid={`byb-match-row-${row.row}`}>
                      <div>
                        <p className="text-xs font-medium text-heading">{row.name || `Row ${row.row}`}</p>
                        <p className="text-xs text-muted-foreground">{row.email || "No email on this row"}</p>
                        {row.incomingEventDate ? (
                          <p className="text-xs text-muted-foreground">
                            Incoming event: {row.incomingEventDate}{row.incomingEventType ? ` · ${row.incomingEventType}` : ""}
                          </p>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {row.alreadyImported
                          ? "Already imported"
                          : `New ${entityNoun}`}
                        {" — "}
                        {row.reason || "No match — this will create a new record."}
                      </p>
                      {previewSkipped ? (
                        <p className="text-xs text-destructive">{previewRow?.message ?? "This row cannot be imported as entered."}</p>
                      ) : row.alreadyImported ? (
                        <p className="text-xs text-muted-foreground" data-testid="byb-already-imported">
                          Exact repeat of a record already imported. It will be left out automatically.
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            data-testid="byb-match-choice-import"
                            className={`rounded-md border px-2 py-1 text-xs ${
                              action === "create_new"
                                ? "border-primary bg-primary/10 font-medium text-heading"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                            onClick={() => onMatchAction(index, "create_new")}
                          >
                            Import as new
                          </button>
                          <button
                            type="button"
                            data-testid="byb-match-choice-skip"
                            className={`rounded-md border px-2 py-1 text-xs ${
                              action === "skip"
                                ? "border-primary bg-primary/10 font-medium text-heading"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                            onClick={() => onMatchAction(index, "skip")}
                          >
                            {venueReview ? "Don't import" : "Skip"}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {heldMatchIndexes.length > 0 ? (
            <div className="space-y-2" data-testid="byb-held-rows">
              <div>
                <p className="text-sm font-medium text-foreground">Held</p>
                <p className="text-xs text-muted-foreground">
                  These rows were not imported. Correct the file and import them again.
                </p>
              </div>
              <ul className="space-y-2">
                {heldMatchIndexes.map((index) => {
                  const row = matchRows[index]!;
                  const previewRow = summary.rows[index];
                  return (
                    <li key={row.row} className="space-y-1 rounded-md border border-border bg-card px-3 py-2.5">
                      <p className="text-xs font-medium text-heading">{row.name || `Row ${row.row}`}</p>
                      <p className="text-xs text-destructive">{previewRow?.message ?? "This row cannot be imported as entered."}</p>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {decisionMatchIndexes.length > 0 ? (
            <div className="space-y-2" data-testid="byb-needs-decision">
              <div>
                <p className="text-sm font-medium text-foreground">{venueReview ? "Needs a decision" : "Review each person"}</p>
                <p className="text-xs text-muted-foreground">
                  {clientReview
                    ? "We found possible matches. Matching names, emails, phones, or dates are clues — not proof. Choose whether this is the same Client and same Event, the same Client with an additional Event, a different Client, or something to leave out. Hello to Cheers will not guess."
                    : vendorReview
                      ? "We found possible matches. Matching business names, emails, phones, or websites are clues — not proof. Choose whether this is the same Vendor, a different Vendor, or something to leave out. Hello to Cheers will not guess."
                    : leadReview
                      ? "We found possible matches. Matching names, emails, phones, or dates are clues — not proof. Choose whether this is the same record, a separate inquiry for this person, a separate inquiry for a different person, or something to leave out. Hello to Cheers will not guess."
                      : "Use existing keeps the person already in Hello to Cheers. Create new adds a separate person. Skip leaves the row out. Email alone is not enough to treat two people as the same."}
                </p>
              </div>
              {venueReview && plan && plan.heldCount > 0 ? (
                <p className="text-xs text-amber-800 dark:text-amber-200" data-testid="byb-held-count">
                  {`${plan.heldCount} ${plan.heldCount === 1 ? "row still needs" : "rows still need"} your decision. Ready rows can still be imported; unresolved rows stay held.`}
                </p>
              ) : null}
              <ul className="space-y-2">
                {decisionMatchIndexes.map((index) => {
                  const row = matchRows[index]!;
                  const previewRow = summary.rows[index];
                  const previewSkipped = Boolean(
                    previewRow
                    && importPreviewRowIsHeld(previewRow.disposition),
                  );
                  const unresolved = Boolean(row.needsReview) && !row.alreadyImported && !previewSkipped;
                  const action = matchActions[index] ?? (unresolved ? null : row.defaultAction);
                  const leadChoices: Array<{ option: PersonMatchAction; label: string; testId: string }> = [
                    { option: "use_existing", label: "Same record", testId: "byb-match-choice-same" },
                    { option: "create_same_person", label: "Separate inquiry for this person", testId: "byb-match-choice-same-person" },
                    { option: "create_new", label: "Separate inquiry for a different person", testId: "byb-match-choice-different" },
                    { option: "skip", label: "Don't import", testId: "byb-match-choice-skip" },
                  ];
                  const clientChoices: Array<{ option: PersonMatchAction; label: string; testId: string }> = [
                    { option: "use_existing", label: "Same Client, same Event", testId: "byb-match-choice-same" },
                    { option: "create_same_person", label: "Same Client, additional Event", testId: "byb-match-choice-same-person" },
                    { option: "create_new", label: "Different Client", testId: "byb-match-choice-different" },
                    { option: "skip", label: "Don't import", testId: "byb-match-choice-skip" },
                  ];
                  const vendorChoices: Array<{ option: PersonMatchAction; label: string; testId: string }> = [
                    { option: "use_existing", label: "Same Vendor", testId: "byb-match-choice-same" },
                    { option: "create_new", label: "Different Vendor", testId: "byb-match-choice-different" },
                    { option: "skip", label: "Don't import", testId: "byb-match-choice-skip" },
                  ];
                  const peopleChoices: Array<{ option: PersonMatchAction; label: string; testId: string }> = [
                    { option: "use_existing", label: "Use existing", testId: "byb-match-choice-same" },
                    { option: "create_new", label: "Create new", testId: "byb-match-choice-separate" },
                    { option: "skip", label: "Skip", testId: "byb-match-choice-skip" },
                  ];
                  const choices = clientReview
                    ? clientChoices
                    : vendorReview
                      ? vendorChoices
                      : leadReview
                        ? leadChoices
                        : peopleChoices;
                  return (
                    <li key={row.row} className="space-y-2 rounded-md border border-border bg-card px-3 py-2.5" data-testid={`byb-match-row-${row.row}`}>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Incoming</p>
                          <p className="text-xs font-medium text-heading">{row.name || `Row ${row.row}`}</p>
                          <p className="text-xs text-muted-foreground">{row.email || "No email on this row"}</p>
                          {row.incomingEventDate ? (
                            <p className="text-xs text-muted-foreground">
                              Incoming event: {row.incomingEventDate}{row.incomingEventType ? ` · ${row.incomingEventType}` : ""}
                            </p>
                          ) : null}
                          {row.fileMatchRow ? (
                            <p className="text-xs text-muted-foreground">Matches row {row.fileMatchRow} in this file</p>
                          ) : null}
                        </div>
                        <div>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            {row.fileMatchRow ? "Also in this file" : "Already in Hello to Cheers"}
                          </p>
                          <p className="text-xs font-medium text-heading">{row.matchedName ?? `Existing ${entityNoun}`}</p>
                          <p className="text-xs text-muted-foreground">{row.matchedEmail || "No email on file"}</p>
                          {row.matchedPhone ? <p className="text-xs text-muted-foreground">{row.matchedPhone}</p> : null}
                          {row.matchedEventDate ? (
                            <p className="text-xs text-muted-foreground">
                              {clientReview ? "Event on file: " : "Preferred date on file: "}
                              {row.matchedEventDate}
                            </p>
                          ) : null}
                          {clientReview && row.matchedEvents && row.matchedEvents.length > 0 ? (
                            <p className="text-xs text-muted-foreground">
                              {row.matchedEvents.length === 1
                                ? "This client already has 1 Event"
                                : `This client already has ${row.matchedEvents.length} Events`}
                            </p>
                          ) : null}
                          {vendorReview && row.connectedToThisVenue ? (
                            <p className="text-xs text-muted-foreground">Already connected to this venue</p>
                          ) : null}
                          {vendorReview && row.connectedToThisVenue === false && row.matchedId ? (
                            <p className="text-xs text-muted-foreground">Known in Hello to Cheers, not yet connected to this venue</p>
                          ) : null}
                          {vendorReview && row.isClaimed ? (
                            <p className="text-xs text-muted-foreground">Claimed profile — import will not change their business details</p>
                          ) : null}
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {row.kind === "exact"
                          ? "Possible exact match"
                          : row.kind === "likely"
                            ? "Possible match"
                            : `New ${entityNoun}`}
                        {" — "}
                        {row.reason}
                      </p>
                      {row.signals && row.signals.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Why it was flagged: {row.signals.map((signal) => signalLabel(signal as DuplicateSignal)).join(", ")}
                        </p>
                      ) : null}
                      {row.inquiryNotes && row.inquiryNotes.length > 0 ? (
                        <ul className="text-xs text-muted-foreground list-disc pl-4 space-y-0.5">
                          {row.inquiryNotes.map((note) => (
                            <li key={note}>{note}</li>
                          ))}
                        </ul>
                      ) : null}
                      {row.differences && row.differences.length > 0 ? (
                        <div className="rounded-md border border-border bg-muted/30 px-2 py-1.5 space-y-1">
                          <p className="text-[11px] font-medium text-heading">
                            {row.changedSinceImport
                              ? "This looks like a record you already brought in, with updated details. Choosing Same record keeps what is already in Hello to Cheers."
                              : "Differences"}
                          </p>
                          <ul className="text-xs text-muted-foreground space-y-0.5">
                            {row.differences.map((diff) => (
                              <li key={diff.label}>
                                <span className="font-medium text-heading">{diff.label}:</span> incoming {diff.incoming} · existing {diff.existing}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        {choices.map((choice) => (
                          <button
                            key={choice.option}
                            type="button"
                            data-testid={choice.testId}
                            disabled={choice.option === "use_existing" && !row.matchedId}
                            className={`rounded-md border px-2 py-1 text-xs ${
                              action === choice.option
                                ? "border-primary bg-primary/10 font-medium text-heading"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                            onClick={() => onMatchAction(index, choice.option)}
                          >
                            {choice.label}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {action === "use_existing"
                          ? (clientReview
                            ? "Same Client, same Event — keep existing, nothing overwritten"
                            : vendorReview
                              ? "Same Vendor — use the existing relationship or connect this venue"
                              : leadReview
                                ? "Same record — keep existing, nothing overwritten"
                                : "Use existing")
                          : action === "skip"
                            ? (venueReview ? "Don't import" : "Skip")
                            : action === "create_same_person"
                              ? (clientReview
                                ? "Same Client, additional Event — booking rules still apply"
                                : "Separate inquiry for this person — two inquiries, one person")
                              : action === "create_new"
                                ? (clientReview
                                  ? "Different Client — create a separate Client with this Event"
                                  : vendorReview
                                    ? "Different Vendor — create a distinct Vendor"
                                    : leadReview
                                      ? "Separate inquiry for a different person"
                                      : "Create new")
                                : "Needs your decision"}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {entity === "packages" && (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 space-y-1">
          <p className="text-sm font-medium text-foreground">Included line items</p>
          <p className="text-xs text-muted-foreground">
            Map &quot;Included Items&quot; as <span className="font-mono text-[11px]">description|qty|unit</span> entries separated by semicolons to create package line items. Inventory catalog links are not imported here.
          </p>
        </div>
      )}

      {summary.rows.some((r) => r.message) && (
        <ul className="text-xs space-y-1 rounded-lg border border-border bg-muted/30 px-3 py-2 max-h-36 overflow-y-auto">
          {summary.rows.filter((r) => r.message).slice(0, 40).map((r) => (
            <li
              key={r.rowNumber}
              className={
                r.disposition === "warn_ambiguous_name"
                  ? "text-amber-800 dark:text-amber-200"
                  : "text-destructive"
              }
            >
              Row {r.rowNumber}: {r.message}
            </li>
          ))}
          {summary.rows.filter((r) => r.message).length > 40 && (
            <li className="text-muted-foreground">…and more in the full file</li>
          )}
        </ul>
      )}

      {peopleReview ? null : (
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th className="text-left px-3 py-2 font-medium text-muted-foreground whitespace-nowrap">Status</th>
              {fields.filter((f) => mapping[f.key]).map((f) => (
                <th key={f.key} className="text-left px-3 py-2 font-medium text-muted-foreground whitespace-nowrap">
                  {f.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {preview.map((row, i) => {
              const status = previewStatuses[i];
              const highlight =
                Boolean(status && importPreviewRowIsHeld(status.disposition));
              const warn = status?.disposition === "warn_ambiguous_name";
              return (
                <tr
                  key={i}
                  className={highlight ? "bg-destructive/5" : warn ? "bg-amber-50 dark:bg-amber-950/20" : ""}
                >
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                    {status?.disposition === "ready" && "Import"}
                    {status?.disposition === "warn_ambiguous_name" && "Import (review)"}
                    {status?.disposition === "skip_required" && "Skip — required"}
                    {status?.disposition === "skip_invalid" && "Skip — invalid"}
                    {status?.disposition === "skip_within_file_duplicate" && "Skip — duplicate"}
                    {status?.disposition === "hold" && "Held"}
                  </td>
                  {fields.filter((f) => mapping[f.key]).map((f) => (
                    <td key={f.key} className="px-3 py-2 text-foreground whitespace-nowrap max-w-[140px] truncate">
                      {(row[mapping[f.key]!] ?? "").trim() || (
                        f.required
                          ? <span className="text-destructive">missing</span>
                          : <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}

      {!peopleReview && rows.length > 5 && (
        <p className="text-xs text-muted-foreground">Showing first 5 of {rows.length} rows.</p>
      )}

      <div className="flex justify-between gap-3">
        <Button variant="ghost" size="sm" onClick={onBack} disabled={isPending}>
          <ChevronLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <Button
          size="sm"
          onClick={onImport}
          disabled={confirmDisabled}
          data-testid="byb-import-confirm"
        >
          {isPending ? "Importing…" : !matchReviewReady ? "Checking matches…" : confirmLabel}
        </Button>
      </div>
    </div>
  );
}

// ── Step 4: Results ───────────────────────────────────────────────────────────

function downloadErrorsCsv(errors: ImportResult["errors"], filename: string) {
  const rows = [["Row", "Type", "Message"]];
  for (const e of errors) {
    rows.push([String(e.row), e.kind, e.message.replace(/"/g, '""')]);
  }
  const csv = rows.map((r) => r.map((c) => `"${c}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `import-errors-${filename.replace(".csv", "")}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function StepResults({
  entity,
  result,
  filename,
  onReset,
  venueId,
  embedded,
  onDone,
}: {
  entity: EntityType;
  result: ImportResult;
  filename: string;
  onReset: () => void;
  venueId?: string;
  /** Guided Setup — rendered inside the onboarding wizard rather than /settings/import. */
  embedded?: boolean;
  onDone?: () => void;
}) {
  const meta = ENTITY_META[entity];
  const skipped = result.errors.filter((e) => e.kind === "skipped").length;
  const errored = result.errors.filter((e) => e.kind === "error").length;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="rounded-full bg-success/10 p-2 mt-0.5">
          <Check className="h-4 w-4 text-success" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-foreground">Import complete</h2>
          <p className="text-sm text-muted-foreground mt-0.5">From {filename}</p>
          {result.notice ? (
            <p className="text-sm text-foreground mt-2" data-testid="import-result-notice">{result.notice}</p>
          ) : null}
        </div>
      </div>

      {/* Breakdown */}
      <div className="rounded-xl border border-border divide-y divide-border">
        <div className="flex items-center justify-between px-4 py-2.5">
          <span className="text-sm text-foreground">Imported</span>
          <span className="text-sm font-semibold text-success">{result.imported}</span>
        </div>
        {skipped > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-sm text-foreground">
              Left out
              <span className="ml-1 text-xs text-muted-foreground">used an existing person, missing fields, or you chose skip — see below</span>
            </span>
            <span className="text-sm font-medium text-muted-foreground">{skipped}</span>
          </div>
        )}
        {errored > 0 && (
          <div className="flex items-center justify-between px-4 py-2.5">
            <span className="text-sm text-foreground">Not imported</span>
            <span className="text-sm font-medium text-destructive">{errored}</span>
          </div>
        )}
      </div>

      {result.errors.length > 0 && (
        <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <AlertCircle className="h-4 w-4 shrink-0 text-muted-foreground" />
              {`${result.errors.length} row${result.errors.length !== 1 ? "s" : ""} not imported`}
            </div>
            <button
              type="button"
              onClick={() => downloadErrorsCsv(result.errors, filename)}
              className="text-xs text-primary hover:underline"
            >
              Download CSV
            </button>
          </div>
          <ul className="space-y-1">
            {result.errors.slice(0, 8).map((e, index) => (
              <li key={`${e.row}-${index}`} className="text-xs text-muted-foreground">
                <span className="font-medium">Row {e.row}</span> — {e.message}
              </li>
            ))}
            {result.errors.length > 8 && (
              <li className="text-xs text-muted-foreground">…and {result.errors.length - 8} more (download CSV for full list)</li>
            )}
          </ul>
        </div>
      )}

      {/* The self-service "next step" CTA points at the venue's own app pages
          (/clients, /leads, …) — meaningless to an HQ admin's own session,
          which has no venue of its own. Suppressed in "Importing for
          {venue}" mode (venueId set); a link back to the onboarding
          workspace takes its place below instead. */}
      {result.imported > 0 && !venueId && !embedded && (() => {
        const next = NEXT_STEP[entity];
        return (
          <div className="htc-surface-guidance space-y-2 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-heading">Recommended Next Step</p>
            <p className="text-sm font-medium text-foreground">{next.cta}</p>
            <p className="text-xs text-muted-foreground">{next.detail}</p>
            <Link
              href={next.href}
              className="inline-flex items-center justify-center rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors mt-1"
            >
              {next.cta} →
            </Link>
          </div>
        );
      })()}

      <div className="flex flex-wrap gap-3">
        {embedded ? (
          <button
            type="button"
            onClick={onDone}
            className="text-sm font-medium text-primary hover:underline"
          >
            Continue setting up →
          </button>
        ) : (
          <Link
            href={venueId ? `/admin/onboarding/${venueId}` : meta.resultPath}
            className="text-sm text-muted-foreground hover:text-foreground hover:underline"
          >
            {venueId ? "Back to onboarding workspace →" : `View all ${meta.label.toLowerCase()} →`}
          </Link>
        )}
        <button type="button" onClick={onReset} className="text-sm text-muted-foreground hover:text-foreground hover:underline">
          Import more
        </button>
      </div>
    </div>
  );
}

// ── Progress bar ──────────────────────────────────────────────────────────────

function ProgressBar({ step, total }: { step: number; total: number }) {
  return (
    <div className="flex items-center gap-2 mb-6">
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className={`h-1 flex-1 rounded-full transition-colors ${i < step ? "bg-primary" : "bg-border"}`}
        />
      ))}
    </div>
  );
}

// ── Main wizard ───────────────────────────────────────────────────────────────

// A file with no real header row silently loses its first record — it
// gets consumed as "column headers" instead of imported. Derives the
// headers/rows a step actually sees from the raw as-parsed values (which
// always assume row 1 is headers) plus whether that assumption holds —
// pure and reversible, so toggling never loses or reshuffles data.
function deriveHeadersRows(rawHeaders: string[], rawRows: CsvRow[], hasHeaderRow: boolean): { headers: string[]; rows: CsvRow[] } {
  if (hasHeaderRow) return { headers: rawHeaders, rows: rawRows };
  const headers = rawHeaders.map((_, i) => `Column ${i + 1}`);
  const headerAsRow: CsvRow = {};
  rawHeaders.forEach((h, i) => { headerAsRow[headers[i]] = h; });
  const rows = [headerAsRow, ...rawRows.map((r) => {
    const nr: CsvRow = {};
    rawHeaders.forEach((h, i) => { nr[headers[i]] = r[h] ?? ""; });
    return nr;
  })];
  return { headers, rows };
}

/**
 * White-Glove Migration (Hospitality Success Platform §2.2a step 4) — the
 * optional `venueId` prop is what turns this into the "Importing for
 * {venue}" staff mode: same wizard, same steps, but every write is scoped
 * to the given venue via the admin actions rather than the caller's own
 * session (an HQ admin has no venue of their own).
 */
const ALL_ENTITIES: EntityType[] = ["couples", "leads", "vendors", "inventory", "packages"];

export function ImportWizard({
  initialEntity,
  venueId,
  sourceLabel,
  embedded,
  onDone,
  cutover,
  knownSpaceNames,
  allowedEntities = ALL_ENTITIES,
}: {
  initialEntity?: EntityType;
  venueId?: string;
  /** Guided Setup's source picker (Weven / another platform / spreadsheet / files / manual) — recorded on the import batch, never assumed to mean a real integration exists. */
  sourceLabel?: string;
  /** Rendered inside the onboarding wizard rather than /settings/import — suppresses outbound "go look at your data" links in favor of handing control back to the wizard. */
  embedded?: boolean;
  onDone?: () => void;
  cutover?: { readyForDatedEvents: boolean; message: string | null };
  knownSpaceNames?: readonly string[];
  allowedEntities?: EntityType[];
}) {
  const router = useRouter();
  const [step, setStep]         = React.useState<number>(initialEntity ? 1 : 0);
  const [entity, setEntity]     = React.useState<EntityType | null>(initialEntity ?? null);
  const [rawHeaders, setRawHeaders] = React.useState<string[]>([]);
  const [rawRows, setRawRows]       = React.useState<CsvRow[]>([]);
  const [hasHeaderRow, setHasHeaderRow] = React.useState(true);
  const [filename, setFilename] = React.useState("");
  const [mapping, setMapping]   = React.useState<FieldMapping>({});
  const [assisted, setAssisted] = React.useState(false);
  const [result, setResult]     = React.useState<ImportResult | null>(null);
  const [seedNotice, setSeedNotice] = React.useState<string | null>(null);
  const [seedBusy, setSeedBusy] = React.useState(false);
  const [pending, startTransition] = useTransition();
  const [matchRows, setMatchRows] = React.useState<PersonMatchPreviewRow[]>([]);
  const [matchActions, setMatchActions] = React.useState<Array<PersonMatchAction | null>>([]);
  const [matchReviewReady, setMatchReviewReady] = React.useState(true);
  const [matchPreviewKey, setMatchPreviewKey] = React.useState<string | null>(null);

  // Keep category copy in sync when the guided BYB stage changes without remounting.
  React.useEffect(() => {
    if (initialEntity === undefined) return;
    if (entity === initialEntity && step >= 1) return;
    setEntity(initialEntity);
    setStep(1);
    setRawHeaders([]);
    setRawRows([]);
    setHasHeaderRow(true);
    setFilename("");
    setMapping({});
    setAssisted(false);
    setResult(null);
    setMatchRows([]);
    setMatchActions([]);
    setMatchPreviewKey(null);
    setMatchReviewReady(true);
  }, [initialEntity]); // eslint-disable-line react-hooks/exhaustive-deps -- sync from parent stage only

  // White Glove: operator chose "Import in venue workspace" on a received material.
  // Fetch via authorized signed URL and feed the existing parse path — no second upload.
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    let raw: string | null = null;
    try {
      if (venueId) {
        const key = `wg-seed-material:${venueId}`;
        raw = sessionStorage.getItem(key);
        if (raw) sessionStorage.removeItem(key);
      }
      if (!raw) {
        raw = sessionStorage.getItem("wg-seed-material:pending");
        if (raw) sessionStorage.removeItem("wg-seed-material:pending");
      }
    } catch {
      return;
    }
    if (!raw) return;
    let seed: { materialId?: string; fileName?: string; entity?: EntityType; venueId?: string };
    try {
      seed = JSON.parse(raw) as typeof seed;
    } catch {
      return;
    }
    if (venueId && seed.venueId && seed.venueId !== venueId) return;
    if (!seed.materialId || !seed.entity) return;
    const entityType = seed.entity;
    setEntity(entityType);
    setStep(1);
    setSeedBusy(true);
    setSeedNotice(`Loading ${seed.fileName ?? "uploaded material"}…`);
    void (async () => {
      try {
        const metaRes = await fetch(
          `/api/admin/onboarding/materials/${encodeURIComponent(seed.materialId!)}/file?format=json`,
          { credentials: "include" },
        );
        const meta = (await metaRes.json()) as {
          ok?: boolean;
          signedUrl?: string;
          fileName?: string;
          contentType?: string | null;
          error?: string;
        };
        if (!metaRes.ok || !meta.signedUrl) {
          setSeedNotice(meta.error || "Could not load the uploaded material.");
          return;
        }
        const fileRes = await fetch(meta.signedUrl);
        if (!fileRes.ok) {
          setSeedNotice("Could not download the uploaded material.");
          return;
        }
        const blob = await fileRes.blob();
        const name = meta.fileName || seed.fileName || "material";
        const file = new File([blob], name, {
          type: meta.contentType || blob.type || "application/octet-stream",
        });
        setSeedNotice(`Received file ready for ${ENTITY_META[entityType].label} import — reviewing…`);
        const lower = name.toLowerCase();
        if (lower.endsWith(".csv")) {
          Papa.parse<CsvRow>(file, {
            header: true,
            skipEmptyLines: true,
            complete(result) {
              const headers = result.meta.fields ?? [];
              if (headers.length === 0 || result.data.length === 0) {
                setSeedNotice("That CSV has no usable rows.");
                return;
              }
              handleParsed(headers, result.data, name, false);
              setSeedNotice(
                `Staged from White Glove material “${name}”. Review mapping before import — nothing is committed yet.`,
              );
            },
            error(err) {
              setSeedNotice(err.message);
            },
          });
        } else {
          const formData = new FormData();
          formData.append("file", file);
          const parsed = await parseImportFileAction(formData, entityType);
          if (!parsed.ok) {
            setSeedNotice(parsed.message);
            return;
          }
          handleParsed(parsed.headers, parsed.rows as CsvRow[], name, parsed.assisted);
          setSeedNotice(
            `Staged from White Glove material “${name}”. Review mapping before import — nothing is committed yet.`,
          );
        }
      } catch (err) {
        setSeedNotice(err instanceof Error ? err.message : "Could not load material.");
      } finally {
        setSeedBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot seed on mount
  }, [venueId]);

  const { headers, rows } = React.useMemo(
    () => deriveHeadersRows(rawHeaders, rawRows, hasHeaderRow),
    [rawHeaders, rawRows, hasHeaderRow],
  );

  function handleEntitySelect(e: EntityType) {
    setEntity(e);
    setStep(1);
  }

  // hasRealHeaders distinguishes a genuine header row from the "Column 1,
  // Column 2…" placeholders deriveHeadersRows falls back to when there
  // isn't one. Found live: reusing a saved mapping when headers are those
  // placeholders is actively dangerous, not just unhelpful — "Column 1..5"
  // from one header-less paste looks identical to "Column 1..5" from any
  // other header-less paste of a completely different list, so
  // loadSavedMapping's headers-match check would silently reapply a
  // stale mapping from an unrelated earlier import (wrong field assigned
  // to wrong data, with no error until the import itself fails).
  function guessMapping(h: string[], hasRealHeaders: boolean) {
    if (hasRealHeaders) {
      const saved = loadSavedMapping(entity!, h);
      if (saved) { setMapping(saved); return; }
    }
    setMapping(suggestHeaderMapping(entity!, h));
  }

  function handleParsed(h: string[], r: CsvRow[], name: string, wasAssisted: boolean) {
    // A real header never itself looks like a phone number, email, or
    // date — if row 1 does, it's very likely a data row, not headers.
    const headerRowLikely = looksLikeHeaderRow(h);
    setRawHeaders(h);
    setRawRows(r);
    setHasHeaderRow(headerRowLikely);
    setFilename(name);
    setAssisted(wasAssisted);
    const derivedHeaders = deriveHeadersRows(h, r, headerRowLikely).headers;
    guessMapping(derivedHeaders, headerRowLikely && !isSyntheticColumnHeaders(derivedHeaders));
    setStep(2);
  }

  function handleToggleHeaderRow(next: boolean) {
    setHasHeaderRow(next);
    const derivedHeaders = deriveHeadersRows(rawHeaders, rawRows, next).headers;
    guessMapping(derivedHeaders, next && !isSyntheticColumnHeaders(derivedHeaders));
  }

  function handleImport() {
    if (!entity) return;
    // Only worth remembering against real column names — saving a mapping
    // keyed on "Column 1, Column 2…" would just set up the exact same
    // stale-reuse trap for the next header-less import (whether those
    // placeholders came from a headerless CSV or from the paste-fallback
    // splitter in lib/luv/import-assist.ts).
    if (hasHeaderRow && !isSyntheticColumnHeaders(headers)) saveMapping(entity, headers, mapping);
    startTransition(async () => {
      let res: ImportResult;
      if (entity === "couples") {
        const inputRows = rows.map((r) => rowToClientInput(r, mapping));
        res = venueId ? await importCouplesForVenueAction(venueId, inputRows, sourceLabel, matchActions) : await importCouplesAction(inputRows, sourceLabel, matchActions);
      } else if (entity === "leads") {
        const inputRows = rows.map((r) => rowToLeadInput(r, mapping));
        res = venueId ? await importLeadsForVenueAction(venueId, inputRows, sourceLabel, matchActions) : await importLeadsAction(inputRows, sourceLabel, matchActions);
      } else if (entity === "vendors") {
        const inputRows = rows.map((r) => rowToVendorInput(r, mapping));
        res = venueId ? await importVendorsForVenueAction(venueId, inputRows, sourceLabel, matchActions) : await importVendorsAction(inputRows, sourceLabel, matchActions);
      } else if (entity === "inventory") {
        const inputRows = rows.map((r) => rowToInventoryInput(r, mapping));
        res = venueId ? await importInventoryForVenueAction(venueId, inputRows) : await importInventoryAction(inputRows, sourceLabel);
      } else {
        const inputRows = rows.map((r) => rowToPackageInput(r, mapping));
        res = venueId ? await importPackagesForVenueAction(venueId, inputRows) : await importPackagesAction(inputRows, sourceLabel);
      }
      setResult(res);
      setStep(4);
      router.refresh();
    });
  }

  function handleReset() {
    setStep(initialEntity ? 1 : 0);
    setEntity(initialEntity ?? null);
    setRawHeaders([]);
    setRawRows([]);
    setHasHeaderRow(true);
    setFilename("");
    setMapping({});
    setAssisted(false);
    setResult(null);
    setMatchRows([]);
    setMatchActions([]);
    setMatchPreviewKey(null);
  }

  const totalSteps = 4; // 0 = entity select, 1-4 = upload/map/preview/results (entity select is outside progress)
  const showProgress = step > 0;
  const datedEventsMessage = cutover && !cutover.readyForDatedEvents ? cutover.message : null;

  return (
    <div className="rounded-xl border border-border bg-card p-6">
      {showProgress && <ProgressBar step={step} total={totalSteps} />}
      {seedNotice || seedBusy ? (
        <p
          className="mb-4 text-xs text-muted-foreground rounded-md border bg-muted/30 px-3 py-2"
          data-testid="wg-import-seed-notice"
        >
          {seedBusy ? "Loading White Glove material…" : seedNotice}
        </p>
      ) : null}
      {datedEventsMessage && entity === "couples" ? (
        <p className="mb-4 text-xs text-amber-800 dark:text-amber-200">
          {datedEventsMessage} Leads can still be imported.
        </p>
      ) : null}

      {step === 0 && (
        <StepEntitySelect
          onSelect={handleEntitySelect}
          datedEventsMessage={datedEventsMessage}
          allowedEntities={allowedEntities}
        />
      )}

      {step === 1 && entity && (
        <StepUpload
          entity={entity}
          onParsed={handleParsed}
          onBack={() => { if (!initialEntity) setStep(0); }}
        />
      )}

      {step === 2 && entity && (
        <StepMapFields
          entity={entity}
          headers={headers}
          rows={rows}
          mapping={mapping}
          onChange={setMapping}
          onNext={() => {
            setStep(3);
            if (entity === "couples" || entity === "leads" || entity === "vendors") {
              const previewKey = JSON.stringify({ entity, mapping, rowCount: rows.length });
              if (matchPreviewKey === previewKey && matchRows.length === rows.length) {
                setMatchReviewReady(true);
                return;
              }
              setMatchReviewReady(false);
              const people = entity === "couples"
                ? rows.map((r) => rowToClientInput(r, mapping))
                : entity === "vendors"
                  ? rows.map((r) => rowToVendorInput(r, mapping))
                  : rows.map((r) => rowToLeadInput(r, mapping));
              void previewPersonMatchesAction(entity, people, venueId).then((preview) => {
                setMatchRows(preview);
                setMatchActions(preview.map((row) => (
                  row.needsReview && !row.alreadyImported ? null : row.defaultAction
                )));
                setMatchPreviewKey(previewKey);
                setMatchReviewReady(true);
              }).catch(() => {
                setMatchRows([]);
                setMatchActions([]);
                setMatchPreviewKey(null);
                setMatchReviewReady(false);
                toast.error("Could not check existing records. Go back and try Preview again.");
              });
            } else {
              setMatchRows([]);
              setMatchActions([]);
              setMatchPreviewKey(null);
              setMatchReviewReady(true);
            }
          }}
          onBack={() => setStep(1)}
          hasHeaderRow={hasHeaderRow}
          headerRowLikely={looksLikeHeaderRow(rawHeaders)}
          onToggleHeaderRow={handleToggleHeaderRow}
        />
      )}

      {step === 3 && entity && (
        <StepPreview
          entity={entity}
          headers={headers}
          rows={rows}
          mapping={mapping}
          assisted={assisted}
          onImport={handleImport}
          onBack={() => setStep(2)}
          isPending={pending}
          matchRows={matchRows}
          matchActions={matchActions}
          matchReviewReady={matchReviewReady}
          knownSpaceNames={knownSpaceNames}
          onMatchAction={(index, action) => {
            setMatchActions((current) => {
              const next = current.slice();
              next[index] = action;
              return next;
            });
          }}
        />
      )}

      {step === 4 && entity && result && (
        <StepResults
          entity={entity}
          result={result}
          filename={filename}
          onReset={handleReset}
          venueId={venueId}
          embedded={embedded}
          onDone={onDone}
        />
      )}
    </div>
  );
}
