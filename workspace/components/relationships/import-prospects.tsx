"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const FIELDS = [
  ["venueName", "Venue name"],
  ["contactName", "Contact name"],
  ["firstName", "First name"],
  ["lastName", "Last name"],
  ["email", "Email"],
  ["phone", "Phone"],
  ["website", "Website"],
  ["city", "City"],
  ["state", "State"],
  ["source", "Source / referral source"],
  ["notes", "Notes"],
] as const;

type Field = (typeof FIELDS)[number][0];
type Mapping = Partial<Record<Field, string | null>>;
type Decision = "import" | "skip" | "import_separate";

type Match = {
  origin: "existing" | "file";
  reason: string;
  fileIndex?: number;
  venueName: string;
  city: string;
  state: string;
  contactName: string;
  email: string;
  phone: string;
  status?: string;
  salesStage?: string;
};

type PreviewRow = {
  index: number;
  values: Record<Field, string>;
  kind: "new" | "exact" | "potential" | "invalid";
  issues: string[];
  matches: Match[];
  defaultDecision: Decision;
  decisionLocked: boolean;
  allowedDecisions: Decision[];
};

type Preview = {
  headers: string[];
  mapping: Mapping;
  rowCount: number;
  rows: PreviewRow[];
};

type Summary = {
  imported: number;
  skippedExact: number;
  skippedReview: number;
  invalid: number;
  created: Array<{ id: string; venueName: string; email: string }>;
};

const REASON_LABEL: Record<string, string> = {
  exact_email_and_venue: "Exact match — same email and venue",
  already_imported: "Already imported",
  duplicate_in_file: "Duplicate row in this file",
  same_venue: "Possible match — same venue",
  same_email_different_venue: "Possible match — same email at a different venue",
};

const DECISION_LABEL: Record<Decision, string> = {
  import: "Import",
  skip: "Skip",
  import_separate: "Import as a separate venue",
};

export function ImportProspectsButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"upload" | "map" | "review" | "done">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function close() {
    setOpen(false);
    setStep("upload");
    setFile(null);
    setPreview(null);
    setMapping({});
    setDecisions({});
    setSummary(null);
    setError(null);
    router.refresh();
  }

  async function requestPreview(nextFile: File, nextMapping?: Mapping) {
    setPending(true);
    setError(null);
    try {
      const body = new FormData();
      body.set("file", nextFile);
      if (nextMapping) body.set("mapping", JSON.stringify(nextMapping));
      const res = await fetch("/api/relationships/import", { method: "POST", body });
      const data = (await res.json()) as { error?: string; preview?: Preview };
      if (!res.ok || !data.preview) {
        setError(data.error || "Could not read that file");
        return null;
      }
      setPreview(data.preview);
      setMapping(data.preview.mapping);
      const nextDecisions: Record<number, Decision> = {};
      for (const row of data.preview.rows) {
        nextDecisions[row.index] = row.defaultDecision;
      }
      setDecisions(nextDecisions);
      return data.preview;
    } catch {
      setError("Network error");
      return null;
    } finally {
      setPending(false);
    }
  }

  async function onUpload(nextFile: File) {
    setFile(nextFile);
    const result = await requestPreview(nextFile);
    if (result) setStep("map");
  }

  async function onPreview() {
    if (!file) return;
    const result = await requestPreview(file, mapping);
    if (result) setStep("review");
  }

  async function onCommit() {
    if (!preview || pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/relationships/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rows: preview.rows.map((row) => ({
            ...row.values,
            decision: decisions[row.index] ?? row.defaultDecision,
          })),
        }),
      });
      const data = (await res.json()) as { error?: string; summary?: Summary };
      if (!res.ok || !data.summary) {
        setError(data.error || "Import failed");
        return;
      }
      setSummary(data.summary);
      setStep("done");
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-sm bg-[var(--true-white)] px-3 py-1.5 text-sm text-[var(--forest-sage)] ring-1 ring-[color-mix(in_srgb,var(--taupe-medium)_50%,transparent)] hover:bg-[var(--header-linen)]"
      >
        Import Prospects
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[color-mix(in_srgb,var(--forest-sage)_28%,transparent)] px-4 py-10">
          <div className="ws-panel w-full max-w-5xl p-6">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className="ws-eyebrow">Sales</p>
                <h2 className="font-heading text-2xl">Import Prospects</h2>
                <p className="mt-2 max-w-2xl text-sm ws-muted">
                  New venues enter the Sales pipeline at Inquiry. Nothing is emailed,
                  enrolled in a sequence, or given a follow-up task.
                </p>
              </div>
              <button type="button" onClick={close} className="text-sm ws-muted hover:text-foreground">
                Close
              </button>
            </div>

            {error ? <p className="mb-4 text-sm text-[var(--dusty-rose)]">{error}</p> : null}

            {step === "upload" ? (
              <label className="block rounded-sm border border-dashed border-[color-mix(in_srgb,var(--taupe-medium)_70%,transparent)] px-4 py-8 text-sm">
                <span className="font-medium">Upload a CSV or .xlsx file</span>
                <span className="mt-1 block ws-muted">Up to 500 rows. Venue name is required.</span>
                <input
                  className="mt-4 block text-sm"
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  disabled={pending}
                  onChange={(event) => {
                    const next = event.target.files?.[0];
                    if (next) void onUpload(next);
                  }}
                />
              </label>
            ) : null}

            {step === "map" && preview ? (
              <div>
                <p className="mb-3 text-sm">
                  {file?.name} · {preview.rowCount} rows. Column headings were recognized.
                  Change any field that landed in the wrong column.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {FIELDS.map(([field, label]) => (
                    <label key={field} className="block text-sm">
                      <span className="ws-eyebrow">
                        {label}
                        {field === "venueName" ? "" : " (optional)"}
                      </span>
                      <select
                        className="mt-1 w-full rounded-sm border border-[color-mix(in_srgb,var(--taupe-medium)_50%,transparent)] bg-[var(--true-white)] px-3 py-2 text-sm"
                        value={mapping[field] ?? ""}
                        onChange={(event) =>
                          setMapping((current) => ({
                            ...current,
                            [field]: event.target.value || null,
                          }))
                        }
                      >
                        <option value="">Not in this file</option>
                        {preview.headers.map((header) => (
                          <option key={header} value={header}>
                            {header}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="mt-5 flex gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void onPreview()}
                    className="rounded-sm bg-[var(--forest-sage)] px-4 py-2 text-sm text-[var(--true-white)] disabled:opacity-60"
                  >
                    {pending ? "Reading…" : "Preview rows"}
                  </button>
                  <button type="button" onClick={() => setStep("upload")} className="px-3 py-2 text-sm">
                    Choose a different file
                  </button>
                </div>
              </div>
            ) : null}

            {step === "review" && preview ? (
              <div>
                <p className="mb-3 text-sm">
                  Exact matches stay skipped. Possible matches stay skipped unless you
                  choose to import them as a separate venue. Existing records are not changed.
                </p>
                <div className="max-h-[28rem] overflow-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="ws-eyebrow">
                        <th className="px-2 py-2">Venue</th>
                        <th className="px-2 py-2">Contact</th>
                        <th className="px-2 py-2">Email</th>
                        <th className="px-2 py-2">Review</th>
                        <th className="px-2 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((row) => (
                        <tr key={row.index} className="align-top border-t border-[color-mix(in_srgb,var(--taupe-medium)_30%,transparent)]">
                          <td className="px-2 py-3">
                            {row.values.venueName || "—"}
                            <p className="text-xs ws-muted">
                              {[row.values.city, row.values.state].filter(Boolean).join(", ")}
                            </p>
                          </td>
                          <td className="px-2 py-3">
                            {[row.values.firstName, row.values.lastName].filter(Boolean).join(" ") ||
                              row.values.contactName ||
                              "—"}
                          </td>
                          <td className="px-2 py-3">{row.values.email || "—"}</td>
                          <td className="px-2 py-3">
                            {row.kind === "new" ? <p>New prospect</p> : null}
                            {row.kind === "invalid" ? (
                              <p className="text-[var(--dusty-rose)]">{row.issues.join(" ")}</p>
                            ) : null}
                            {row.matches.map((match, matchIndex) => (
                              <div key={`${row.index}-${matchIndex}`} className="mb-2">
                                <p>{REASON_LABEL[match.reason] ?? match.reason}</p>
                                <p className="text-xs ws-muted">
                                  {match.origin === "file"
                                    ? `Row ${match.fileIndex! + 1} in this file`
                                    : "Existing record"}
                                  {": "}
                                  {match.venueName}
                                  {match.contactName ? ` · ${match.contactName}` : ""}
                                  {match.email ? ` · ${match.email}` : ""}
                                  {match.phone ? ` · ${match.phone}` : ""}
                                  {match.city || match.state
                                    ? ` · ${[match.city, match.state].filter(Boolean).join(", ")}`
                                    : ""}
                                </p>
                              </div>
                            ))}
                          </td>
                          <td className="px-2 py-3">
                            <select
                              aria-label={`Action for ${row.values.venueName || `row ${row.index + 1}`}`}
                              disabled={row.decisionLocked}
                              value={decisions[row.index] ?? row.defaultDecision}
                              onChange={(event) =>
                                setDecisions((current) => ({
                                  ...current,
                                  [row.index]: event.target.value as Decision,
                                }))
                              }
                              className="rounded-sm border border-[color-mix(in_srgb,var(--taupe-medium)_50%,transparent)] bg-[var(--true-white)] px-2 py-1 text-sm disabled:opacity-70"
                            >
                              {row.allowedDecisions.map((decision) => (
                                <option key={decision} value={decision}>
                                  {DECISION_LABEL[decision]}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-5 flex gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void onCommit()}
                    className="rounded-sm bg-[var(--forest-sage)] px-4 py-2 text-sm text-[var(--true-white)] disabled:opacity-60"
                  >
                    {pending ? "Importing…" : "Import approved prospects"}
                  </button>
                  <button type="button" onClick={() => setStep("map")} className="px-3 py-2 text-sm">
                    Back to mapping
                  </button>
                </div>
              </div>
            ) : null}

            {step === "done" && summary ? (
              <div>
                <h3 className="font-heading text-xl">Import complete</h3>
                <ul className="mt-3 space-y-1 text-sm">
                  <li>Imported: {summary.imported}</li>
                  <li>Skipped exact matches: {summary.skippedExact}</li>
                  <li>Skipped for review: {summary.skippedReview}</li>
                  <li>Invalid rows: {summary.invalid}</li>
                </ul>
                {summary.created.length > 0 ? (
                  <ul className="mt-4 space-y-1 text-sm">
                    {summary.created.map((row) => (
                      <li key={row.id}>
                        {row.venueName}
                        {row.email ? ` · ${row.email}` : ""} — Inquiry
                      </li>
                    ))}
                  </ul>
                ) : null}
                <button
                  type="button"
                  onClick={close}
                  className="mt-5 rounded-sm bg-[var(--forest-sage)] px-4 py-2 text-sm text-[var(--true-white)]"
                >
                  Back to Sales
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
