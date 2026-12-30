"use client";

import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { CoupleDocumentViewerDialog } from "@/components/portal/couple-document-viewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { coupleCelebrationMessage } from "@/lib/luv/celebrations";
import { celebrateLuv } from "@/lib/luv/celebrate";
import { shouldPresentVerifiedCelebration } from "@/lib/luv/verified-domain-celebrations";
import { formatPortalPaymentDate } from "@/lib/portal/payment-display-date";
import { coupleDocumentStatusBadge } from "@/lib/portal/couple-document-status";
import {
  coupleDocumentViewTarget,
  type CoupleDocumentViewTarget,
} from "@/lib/portal/couple-document-viewer";
import { portalFocusElementId } from "@/lib/portal/workspace-routing";
import {
  DOCS_QUESTIONNAIRE_HANDOFF_KEY,
  isSubmittedQuestionnaireDocumentStatus,
  submittedQuestionnaireTitle,
} from "@/lib/questionnaire-family/submitted-answers";

// ── Types ─────────────────────────────────────────────────────────────────────

type DocType =
  | "contract" | "invoice" | "upload" | "planning_guide"
  | "brochure" | "receipt" | "package" | "insurance" | "floor_plan" | "menu" | "permit"
  | "event_order" | "event_inventory" | "client_choices" | "other";

type DocumentsNavigate = (s: "questionnaire" | "event-order" | "inventory") => void;

type LineItem = { id: string; description: string; quantity: number; unitPrice: number; amount: number; type: string };

type CoupleDocument = {
  id: string;
  docType: DocType;
  name: string;
  status: string | null;
  signedAt: string | null;
  amount: number | null;
  balanceDue?: number | null;
  invoiceNumber?: string | null;
  fileUrl: string | null;
  fileSize: number | null;
  mimeType: string | null;
  content?: string | null;
  signToken?: string | null;
  lineItems?: LineItem[];
  uploadedBy: "couple" | "venue" | "vendor";
  vendorName?: string | null;
  shareWithVenue?: boolean;
  createdAt: string;
  clientAgreedAt?: string | null;
  portalSection?: string | null;
};

type PaidLineItem = { id: string; label: string; amount: number; paidAt: string; paidAmount: number | null; paymentMethod: string | null; scheduleTitle: string };

type PortalScheduleLine = { id: string; label: string; amount: number; dueDate: string | null; status: string };
type PortalSchedule = { id: string; title: string; invoiceId?: string | null; lineItems: PortalScheduleLine[] };

type QuestionnaireDocSummary = {
  questionnaire_id?: string;
  access_key?: string;
  kind?: string;
  status: string;
};

// ── Constants ─────────────────────────────────────────────────────────────────

const DOC_META: Record<DocType, { emoji: string; label: string; color: string }> = {
  contract:       { emoji: "📝", label: "Contract",       color: "bg-blue-50 text-blue-700 border-blue-100" },
  invoice:        { emoji: "🧾", label: "Invoice",        color: "bg-amber-50 text-amber-700 border-amber-100" },
  upload:         { emoji: "📎", label: "Document",       color: "bg-gray-50 text-gray-600 border-gray-100" },
  planning_guide: { emoji: "📋", label: "Planning Guide", color: "bg-purple-50 text-purple-700 border-purple-100" },
  brochure:       { emoji: "📄", label: "Brochure",       color: "bg-gray-50 text-gray-600 border-gray-100" },
  receipt:        { emoji: "🧾", label: "Receipt",        color: "bg-green-50 text-green-700 border-green-100" },
  package:        { emoji: "📦", label: "Package",        color: "bg-indigo-50 text-indigo-700 border-indigo-100" },
  insurance:      { emoji: "🛡️", label: "Insurance",      color: "bg-sky-50 text-sky-700 border-sky-100" },
  floor_plan:     { emoji: "🗺️", label: "Floor Plan",     color: "bg-teal-50 text-teal-700 border-teal-100" },
  menu:           { emoji: "🍽️", label: "Menu",           color: "bg-orange-50 text-orange-700 border-orange-100" },
  permit:         { emoji: "📜", label: "Permit",         color: "bg-gray-50 text-gray-600 border-gray-100" },
  event_order:    { emoji: "📦", label: "Event Order",    color: "bg-emerald-50 text-emerald-700 border-emerald-100" },
  event_inventory:{ emoji: "🪑", label: "Inventory",      color: "bg-teal-50 text-teal-700 border-teal-100" },
  client_choices: { emoji: "✅", label: "Selections",     color: "bg-violet-50 text-violet-700 border-violet-100" },
  other:          { emoji: "📁", label: "File",           color: "bg-gray-50 text-gray-600 border-gray-100" },
};

function StatusBadge({ doc }: { doc: CoupleDocument }) {
  const badge = coupleDocumentStatusBadge(doc.docType, doc.status);
  if (!badge) return null;
  const label = doc.docType === "contract" && doc.status === "sent" && !doc.signToken
    ? "Not ready to sign"
    : badge.label;
  return <Badge className={`text-[10px] px-1.5 py-0 border ${badge.color}`}>{label}</Badge>;
}

function fmtDate(iso: string, timeZone?: string | null) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(timeZone ? { timeZone } : {}),
  });
}

function fmtCurrency(n: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(n);
}

function fmtBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1)} MB`;
}

// ── Contract card — real content, read inline, sign if pending ────────────────

function ContractCard({
  doc,
  token,
  venueTimezone,
  onOpenFile,
}: {
  doc: CoupleDocument;
  token: string;
  venueTimezone?: string | null;
  onOpenFile: (doc: CoupleDocumentViewTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const needsSignature = doc.status === "sent" && !!doc.signToken;
  const viewTarget = coupleDocumentViewTarget(doc, token);

  return (
    <div className={`w-full rounded-xl border overflow-hidden ${needsSignature ? "border-amber-300 bg-amber-50/30" : "border-border/60 bg-card"}`}>
      <div className="flex items-center gap-3 px-3 py-3">
        <div className="w-9 h-9 rounded-lg flex items-center justify-center text-lg border bg-blue-50 text-blue-700 border-blue-100 shrink-0">📝</div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-heading truncate">{doc.name}</span>
            <StatusBadge doc={doc} />
          </div>
          <div className="flex items-center gap-3 mt-0.5 text-[11px] text-muted-foreground">
            {doc.signedAt ? <span>Signed {fmtDate(doc.signedAt, venueTimezone)}</span> : <span>Shared {fmtDate(doc.createdAt, venueTimezone)}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {viewTarget && (
            <button
              type="button"
              onClick={() => onOpenFile(viewTarget)}
              data-testid="portal-document-open"
              className="text-xs font-semibold text-[var(--venue-primary)] hover:opacity-80 transition-opacity"
            >
              Open
            </button>
          )}
          {doc.content ? (
            <button type="button" onClick={() => setExpanded((v) => !v)}
              className="text-xs text-[var(--venue-primary)] hover:underline">
              {expanded ? "Hide" : "Review"}
            </button>
          ) : null}
        </div>
      </div>
      {expanded && doc.content && (
        <div className="px-3 pb-3 border-t border-border/40 pt-3">
          <p className="text-sm text-muted-foreground whitespace-pre-wrap leading-relaxed max-h-80 overflow-y-auto">{doc.content}</p>
        </div>
      )}
      {needsSignature && (
        <div className="px-3 pb-3">
          <a href={`/sign/${doc.signToken}`} target="_blank" rel="noopener noreferrer">
            <Button size="sm" className="text-xs">Review &amp; sign →</Button>
          </a>
        </div>
      )}
    </div>
  );
}

// ── Invoice card — real line items + balance due ───────────────────────────────

function InvoiceCard({
  doc,
  token,
  schedule,
  onOpenFile,
}: {
  doc: CoupleDocument;
  token: string;
  schedule?: PortalSchedule | null;
  onOpenFile: (doc: CoupleDocumentViewTarget) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const voided = doc.status === "void";
  const hasBalance = !voided && (doc.balanceDue ?? 0) > 0;
  const viewTarget = coupleDocumentViewTarget(doc, token);

  return (
    <div className={`w-full rounded-xl border overflow-hidden ${hasBalance ? "border-amber-300 bg-amber-50/30" : "border-border/60 bg-card"}`}>
      <div className="flex items-center gap-3 px-3 py-3">
        <div className="w-9 h-9 rounded-lg flex items-center justify-center text-lg border bg-amber-50 text-amber-700 border-amber-100 shrink-0">🧾</div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-heading truncate">{doc.name}</span>
            <StatusBadge doc={doc} />
          </div>
          {doc.invoiceNumber ? (
            <p className="text-[11px] text-muted-foreground">{doc.invoiceNumber}</p>
          ) : null}
          <div className="flex items-center gap-3 mt-0.5 text-[11px] text-muted-foreground">
            <span>Total {fmtCurrency(doc.amount ?? 0)}</span>
            {voided
              ? <span className="font-medium text-heading">· Nothing due</span>
              : hasBalance && <span className="text-amber-700 font-medium">· Balance: {fmtCurrency(doc.balanceDue!)}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {viewTarget && (
            <button
              type="button"
              onClick={() => onOpenFile(viewTarget)}
              data-testid="portal-document-open"
              className="text-xs font-semibold text-[var(--venue-primary)] hover:opacity-80 transition-opacity"
            >
              Open
            </button>
          )}
          <button type="button" onClick={() => setExpanded((v) => !v)} className="text-xs text-[var(--venue-primary)] hover:underline">
            {expanded ? "Hide" : "Details"}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="px-3 pb-3 border-t border-border/40 pt-3 space-y-3">
          {doc.lineItems && doc.lineItems.length > 0 && (
            <div className="space-y-1.5">
              {doc.lineItems.map((li) => (
                <div key={li.id} className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{li.description} {li.quantity !== 1 && <span className="opacity-70">× {li.quantity}</span>}</span>
                  <span className="font-mono">{fmtCurrency(li.amount)}</span>
                </div>
              ))}
            </div>
          )}
          {schedule && schedule.lineItems.length > 0 && (
            <div className="space-y-1.5" data-testid="invoice-installment-schedule">
              <p className="text-[11px] font-medium text-heading">Payment plan</p>
              {schedule.lineItems.map((li) => (
                <div key={li.id} className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {li.label}
                    {li.dueDate ? ` · due ${fmtDate(li.dueDate + "T12:00:00")}` : ""}
                    {" · "}
                    <span className="capitalize">{li.status.replace(/_/g, " ")}</span>
                  </span>
                  <span className="font-mono">{fmtCurrency(li.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {hasBalance && (
        <div className="px-3 pb-3">
          <a href="#payments">
            <Button size="sm" variant="outline" className="text-xs">Go to Payments →</Button>
          </a>
        </div>
      )}
    </div>
  );
}

// ── Event Order card — shared final order; opens existing portal section ─────

function EventOrderCard({
  doc,
  onNavigate,
}: {
  doc: CoupleDocument;
  onNavigate?: DocumentsNavigate;
}) {
  const agreed = Boolean(doc.clientAgreedAt) || doc.status === "agreed";
  return (
    <button
      type="button"
      onClick={() => onNavigate?.("event-order")}
      data-testid="portal-documents-event-order"
      className="w-full text-left flex items-center gap-3 rounded-xl border border-border/60 bg-card px-3 py-3 transition-opacity hover:opacity-90"
    >
      <div className="w-9 h-9 rounded-lg flex items-center justify-center text-lg border bg-emerald-50 text-emerald-700 border-emerald-100 shrink-0">📦</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-heading truncate">{doc.name || "Event Order"}</span>
          <Badge className={`text-[10px] px-1.5 py-0 border ${agreed ? "bg-green-50 text-green-700 border-green-200" : "bg-emerald-50 text-emerald-700 border-emerald-200"}`}>
            {agreed ? "Approved" : "Shared"}
          </Badge>
        </div>
        <div className="flex items-center gap-3 mt-0.5 text-[11px] text-muted-foreground">
          <span>Event Order</span>
          <span>· Shared {fmtDate(doc.createdAt)}</span>
        </div>
      </div>
      <span className="text-xs font-semibold text-[var(--venue-primary)] shrink-0">
        {agreed ? "Open →" : "Review →"}
      </span>
    </button>
  );
}

function InventoryAgreementCard({
  doc,
  onNavigate,
}: {
  doc: CoupleDocument;
  onNavigate?: DocumentsNavigate;
}) {
  return (
    <button
      type="button"
      onClick={() => onNavigate?.("inventory")}
      data-testid="portal-documents-inventory"
      className="w-full text-left flex items-center gap-3 rounded-xl border border-border/60 bg-card px-3 py-3 transition-opacity hover:opacity-90"
    >
      <div className="w-9 h-9 rounded-lg flex items-center justify-center text-lg border bg-teal-50 text-teal-700 border-teal-100 shrink-0">🪑</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-heading truncate">{doc.name || "Inventory Agreement"}</span>
          <Badge className="text-[10px] px-1.5 py-0 border bg-green-50 text-green-700 border-green-200">
            Finalized
          </Badge>
        </div>
        <div className="flex items-center gap-3 mt-0.5 text-[11px] text-muted-foreground">
          <span>Inventory Agreement</span>
          <span>· Locked {fmtDate(doc.createdAt)}</span>
        </div>
      </div>
      <span className="text-xs font-semibold text-[var(--venue-primary)] shrink-0">Open →</span>
    </button>
  );
}

// ── Generic document / receipt row ──────────────────────────────────────────

function DocRow({
  doc,
  token,
  onOpenFile,
}: {
  doc: CoupleDocument;
  token: string;
  onOpenFile: (doc: CoupleDocumentViewTarget) => void;
}) {
  const meta = DOC_META[doc.docType] ?? DOC_META.other;
  const fromVendor =
    doc.uploadedBy === "vendor"
      ? (doc.vendorName?.trim() ? `From ${doc.vendorName.trim()}` : "From your vendors")
      : null;
  const viewTarget = coupleDocumentViewTarget(doc, token);

  return (
    <div className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-card px-3 py-3 group">
      <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-lg border ${meta.color}`}>{meta.emoji}</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-heading truncate">{doc.name}</span>
          {doc.uploadedBy === "couple" && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-muted-foreground border-border">Your upload</Badge>
          )}
          {fromVendor && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 text-muted-foreground border-border">{fromVendor}</Badge>
          )}
        </div>
        <div className="flex items-center gap-3 mt-0.5 text-[11px] text-muted-foreground">
          <span>{meta.label}</span>
          {doc.amount != null && <span>· {fmtCurrency(doc.amount)}</span>}
          {doc.fileSize && <span>· {fmtBytes(doc.fileSize)}</span>}
          <span>· {fmtDate(doc.createdAt)}</span>
        </div>
      </div>
      {viewTarget && (
        <button
          type="button"
          onClick={() => onOpenFile(viewTarget)}
          data-testid="portal-document-open"
          className="shrink-0 text-xs font-semibold text-[var(--venue-primary)] hover:opacity-80 transition-opacity"
        >
          Open
        </button>
      )}
    </div>
  );
}

function ReceiptRow({ r }: { r: PaidLineItem }) {
  return (
    <div className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-card px-3 py-3">
      <div className="w-9 h-9 rounded-lg flex items-center justify-center text-lg border bg-green-50 text-green-700 border-green-100 shrink-0">🧾</div>
      <div className="flex-1 min-w-0">
        <span className="text-sm font-medium text-heading">{r.label}</span>
        <div className="flex items-center gap-3 mt-0.5 text-[11px] text-muted-foreground">
          <span>{fmtCurrency(r.paidAmount ?? r.amount)} paid</span>
          <span>· {formatPortalPaymentDate(r.paidAt)}</span>
          {r.paymentMethod && <span>· {r.paymentMethod}</span>}
        </div>
      </div>
    </div>
  );
}

// Questionnaire cards — same portal questionnaire records (not a second store).
// Submitted/complete open the read-only answers review in the Questionnaire section.
const QUESTIONNAIRE_STATUS_BADGE: Record<string, { label: string; color: string }> = {
  not_started: { label: "Not started", color: "bg-amber-50 text-amber-700 border-amber-200" },
  sent:        { label: "To complete", color: "bg-amber-50 text-amber-700 border-amber-200" },
  in_progress: { label: "In progress", color: "bg-amber-50 text-amber-700 border-amber-200" },
  submitted:   { label: "Submitted",   color: "bg-green-50 text-green-700 border-green-200" },
  resubmitted: { label: "Resubmitted", color: "bg-green-50 text-green-700 border-green-200" },
  changes_requested: { label: "Changes requested", color: "bg-amber-50 text-amber-700 border-amber-200" },
  complete:    { label: "Complete",    color: "bg-green-50 text-green-700 border-green-200" },
  completed:   { label: "Complete",    color: "bg-green-50 text-green-700 border-green-200" },
};

function QuestionnaireCard({
  row,
  onNavigate,
}: {
  row: QuestionnaireDocSummary;
  onNavigate: (s: "questionnaire") => void;
}) {
  const badge = QUESTIONNAIRE_STATUS_BADGE[row.status] ?? QUESTIONNAIRE_STATUS_BADGE.not_started;
  const isDone = isSubmittedQuestionnaireDocumentStatus(row.status);
  const title = submittedQuestionnaireTitle(row.kind);

  return (
    <button
      type="button"
      onClick={() => {
        const key = row.questionnaire_id ?? row.access_key ?? "";
        if (key && typeof window !== "undefined") {
          try {
            sessionStorage.setItem(DOCS_QUESTIONNAIRE_HANDOFF_KEY, key);
          } catch {
            // ignore quota / private mode
          }
        }
        onNavigate("questionnaire");
      }}
      data-testid="portal-documents-questionnaire"
      data-questionnaire-id={row.questionnaire_id ?? ""}
      data-status={row.status}
      className={`w-full text-left flex items-center gap-3 rounded-xl border px-3 py-3 transition-opacity hover:opacity-90 ${isDone ? "border-border/60 bg-card" : "border-amber-300 bg-amber-50/30"}`}
    >
      <div className="w-9 h-9 rounded-lg flex items-center justify-center text-lg border bg-purple-50 text-purple-700 border-purple-100 shrink-0">📋</div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-heading">{title}</span>
          <Badge className={`text-[10px] px-1.5 py-0 border ${badge.color}`}>{badge.label}</Badge>
        </div>
        <p className="text-[11px] text-muted-foreground mt-0.5">
          {isDone
            ? "Your submitted answers — open to review (read-only)."
            : "Open to complete and submit your answers."}
        </p>
      </div>
      <span className="text-xs font-semibold text-[var(--venue-primary)] shrink-0">{isDone ? "Review →" : "Complete →"}</span>
    </button>
  );
}

// ── Upload button ─────────────────────────────────────────────────────────────

function UploadRow({ token, onDone }: { token: string; onDone: () => void }) {
  const [uploading, setUploading] = useState(false);
  const [isInsurance, setIsInsurance] = useState(false);
  const [shareWithVenue, setShareWithVenue] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Deep-link from Tasks "Upload insurance" → classify + require share.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyFocus = () => {
      const hash = window.location.hash.replace(/^#/, "");
      if (hash === "documents/upload") {
        setIsInsurance(true);
        setShareWithVenue(true);
      }
    };
    applyFocus();
    window.addEventListener("hashchange", applyFocus);
    return () => window.removeEventListener("hashchange", applyFocus);
  }, []);

  const handleInsuranceToggle = (checked: boolean) => {
    setIsInsurance(checked);
    if (checked) setShareWithVenue(true);
  };

  const handleShareToggle = (checked: boolean) => {
    if (isInsurance && !checked) {
      toast.error("Event insurance must be shared with your venue.");
      return;
    }
    setShareWithVenue(checked);
  };

  const handleFile = async (file: File) => {
    if (isInsurance && !shareWithVenue) {
      toast.error("Share with venue is required for event insurance.");
      return;
    }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("token", token);
      formData.append("type", "document");

      const res = await fetch("/api/portal/upload", { method: "POST", body: formData });
      const json = await res.json() as { ok?: boolean; url?: string; error?: string };
      if (!json.url) {
        toast.error(json.error ?? "Upload failed. Please try again.");
        return;
      }

      const docRes = await fetch("/api/portal/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          name: file.name.replace(/\.[^.]+$/, ""),
          fileUrl: json.url,
          fileSize: file.size,
          mimeType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : null),
          shareWithVenue: isInsurance ? true : shareWithVenue,
          sourceType: isInsurance ? "insurance" : "upload",
        }),
      });
      const docJson = await docRes.json() as { id?: string; celebrated?: boolean; error?: string };
      if (!docRes.ok || !docJson.id) {
        toast.error(
          docJson.error === "insurance_requires_share"
            ? "Share with venue is required for event insurance."
            : (docJson.error ?? "Could not save document."),
        );
        return;
      }
      if (shouldPresentVerifiedCelebration(docJson.celebrated)) {
        celebrateLuv(coupleCelebrationMessage("insurance_uploaded"));
      }
      onDone();
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      id={portalFocusElementId("documents", "upload")}
      className="flex flex-col items-end gap-2 sm:flex-row sm:items-center sm:gap-3"
    >
      <label className="flex min-h-9 items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
        <input
          type="checkbox"
          checked={isInsurance}
          onChange={(e) => handleInsuranceToggle(e.target.checked)}
          className="h-4 w-4 shrink-0 rounded border border-input bg-background text-primary accent-primary"
          aria-label="Event insurance"
        />
        Event insurance
      </label>
      <label className={`flex min-h-9 items-center gap-2 text-xs font-medium cursor-pointer ${isInsurance ? "text-muted-foreground" : "text-foreground"}`}>
        <input
          type="checkbox"
          checked={shareWithVenue || isInsurance}
          onChange={(e) => handleShareToggle(e.target.checked)}
          className="h-4 w-4 shrink-0 rounded border border-input bg-background text-primary accent-primary disabled:opacity-60"
          disabled={isInsurance}
          aria-label={isInsurance ? "Share with venue (required)" : "Share with venue"}
        />
        Share with venue{isInsurance ? " (required)" : ""}
      </label>
      <input
        ref={fileRef}
        type="file"
        accept="image/*,.pdf,application/pdf"
        className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
        className="min-h-9 border-border bg-background text-foreground hover:bg-muted"
        data-testid="portal-upload-document"
      >
        {uploading ? "Uploading…" : isInsurance ? "+ Upload insurance" : "+ Upload document"}
      </Button>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function CoupleDocumentsSection({
  token,
  onNavigate,
}: {
  token: string;
  onNavigate?: DocumentsNavigate;
}) {
  const [documents, setDocuments] = useState<CoupleDocument[]>([]);
  const [receipts, setReceipts] = useState<PaidLineItem[]>([]);
  const [schedules, setSchedules] = useState<PortalSchedule[]>([]);
  const [questionnaires, setQuestionnaires] = useState<QuestionnaireDocSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewerDoc, setViewerDoc] = useState<CoupleDocumentViewTarget | null>(null);
  const [venueTimezone, setVenueTimezone] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [docsRes, paymentsRes, questionnaireRes] = await Promise.all([
        fetch(`/api/portal/documents?token=${token}`),
        fetch(`/api/portal/payments?token=${token}`),
        fetch(`/api/portal/questionnaire?token=${token}`),
      ]);
      const [docsJson, paymentsJson, questionnaireJson] = await Promise.all([docsRes.json(), paymentsRes.json(), questionnaireRes.json()]);
      setDocuments(docsJson.documents ?? []);
      setVenueTimezone(typeof docsJson.venueTimezone === "string" ? docsJson.venueTimezone : null);
      const list = (questionnaireJson.questionnaires ?? []) as QuestionnaireDocSummary[];
      // Prefer full list; fall back to singular back-compat payload.
      setQuestionnaires(
        list.length > 0
          ? list
          : questionnaireJson.questionnaire
            ? [questionnaireJson.questionnaire as QuestionnaireDocSummary]
            : [],
      );

      // Receipts are derived from paid payment line items — not a separate
      // entity (Client Collaboration Workspace, 2026-07-22): "the client
      // should never need to find these through emails," but Hello to
      // Cheers has no first-class Receipt record, so this reuses the same
      // payment data the Payments tab already reads.
      type Schedule = { id: string; title: string; invoiceId?: string | null; lineItems: { id: string; label: string; amount: number; dueDate?: string | null; status: string; paidAt: string | null; paidAmount: number | null; refundedAmount?: number | null; paymentMethod: string | null; methodFeeAmount?: number | null }[] };
      const nextSchedules = (paymentsJson.schedules ?? []) as Schedule[];
      setSchedules(nextSchedules.map((s) => ({
        id: s.id,
        title: s.title,
        invoiceId: s.invoiceId ?? null,
        lineItems: s.lineItems.map((li) => ({
          id: li.id,
          label: li.label,
          amount: li.amount,
          dueDate: li.dueDate ?? null,
          status: li.status,
        })),
      })));
      const paid: PaidLineItem[] = nextSchedules.flatMap((s) =>
        s.lineItems.filter((li) => (li.status === "paid" || li.status === "partially_refunded") && li.paidAt).map((li) => {
          const kept = Math.max(0, Number(li.paidAmount ?? li.amount) - Number(li.refundedAmount ?? 0));
          return {
            id: li.id, label: li.label, amount: li.amount, paidAt: li.paidAt!,
            paidAmount: kept > 0 ? kept : li.paidAmount,
            paymentMethod: li.paymentMethod, scheduleTitle: s.title,
          };
        }).filter((li) => Number(li.paidAmount ?? 0) > 0.009),
      );
      setReceipts(paid);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [token]);

  if (loading) {
    return <div className="flex items-center justify-center h-64 text-gray-400"><div className="animate-pulse">Loading documents…</div></div>;
  }

  const contracts = documents.filter((d) => d.docType === "contract");
  const invoices = documents.filter((d) => d.docType === "invoice");
  const eventOrders = documents.filter((d) => d.docType === "event_order");
  const inventories = documents.filter((d) => d.docType === "event_inventory");
  const venueShared = documents.filter(
    (d) =>
      d.uploadedBy === "venue"
      && d.docType !== "contract"
      && d.docType !== "invoice"
      && d.docType !== "event_order"
      && d.docType !== "event_inventory",
  );
  const vendorShared = documents.filter((d) => d.uploadedBy === "vendor" && d.docType !== "contract" && d.docType !== "invoice");
  const coupleUploaded = documents.filter((d) => d.uploadedBy === "couple");

  const pendingSignature = contracts.filter((c) => c.status === "sent" && c.signToken);
  const isEmpty = documents.length === 0 && receipts.length === 0 && questionnaires.length === 0;

  return (
    <div id="portal-focus-documents-sign" className="w-full space-y-8">
      <CoupleDocumentViewerDialog
        doc={viewerDoc}
        open={viewerDoc != null}
        onOpenChange={(open) => {
          if (!open) setViewerDoc(null);
        }}
      />
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-heading">Documents</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Contracts, invoices, questionnaires, your Event Order, receipts, and anything your venue or vendors share — all in one place.
          </p>
        </div>
        <UploadRow token={token} onDone={load} />
      </div>

      {isEmpty && (
        <div className="text-center py-16 border border-dashed border-border rounded-xl text-muted-foreground">
          <div className="text-4xl mb-3">📂</div>
          <p className="text-sm font-medium text-heading">No documents yet</p>
          <p className="text-xs mt-1">Contracts, invoices, and shared files from your venue or vendors will appear here automatically.</p>
        </div>
      )}

      {pendingSignature.length > 0 && (
        <div className="w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-3">
          <p className="text-sm font-semibold text-amber-800">
            ✍️ {`${pendingSignature.length} contract${pendingSignature.length === 1 ? "" : "s"} waiting for your signature`}
          </p>
        </div>
      )}

      {contracts.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-heading">Contracts</h3>
          <div className="space-y-2">{contracts.map((doc) => (
            <ContractCard key={doc.id} doc={doc} token={token} venueTimezone={venueTimezone} onOpenFile={setViewerDoc} />
          ))}</div>
        </section>
      )}

      {eventOrders.length > 0 && (
        <section className="space-y-3" data-testid="portal-documents-event-orders">
          <h3 className="text-sm font-semibold text-heading">Event Order</h3>
          <div className="space-y-2">
            {eventOrders.map((doc) => (
              <EventOrderCard key={doc.id} doc={doc} onNavigate={onNavigate} />
            ))}
          </div>
        </section>
      )}

      {inventories.length > 0 && (
        <section className="space-y-3" data-testid="portal-documents-inventories">
          <h3 className="text-sm font-semibold text-heading">Inventory Agreement</h3>
          <div className="space-y-2">
            {inventories.map((doc) => (
              <InventoryAgreementCard key={doc.id} doc={doc} onNavigate={onNavigate} />
            ))}
          </div>
        </section>
      )}

      {questionnaires.length > 0 && onNavigate && (
        <section className="space-y-3" data-testid="portal-documents-questionnaires">
          <h3 className="text-sm font-semibold text-heading">Questionnaires</h3>
          <div className="space-y-2">
            {questionnaires.map((row) => (
              <QuestionnaireCard
                key={row.questionnaire_id ?? row.access_key ?? `${row.kind}-${row.status}`}
                row={row}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        </section>
      )}

      {invoices.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-heading">Invoices</h3>
          <div className="space-y-2">{invoices.map((doc) => (
            <InvoiceCard
              key={doc.id}
              doc={doc}
              token={token}
              schedule={schedules.find((s) => s.invoiceId === doc.id) ?? null}
              onOpenFile={setViewerDoc}
            />
          ))}</div>
        </section>
      )}

      {receipts.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-heading">Receipts</h3>
          <div className="space-y-2">{receipts.map((r) => <ReceiptRow key={r.id} r={r} />)}</div>
        </section>
      )}

      {venueShared.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-heading">From your venue</h3>
          <div className="space-y-2">{venueShared.map((doc) => (
            <DocRow key={doc.id} doc={doc} token={token} onOpenFile={setViewerDoc} />
          ))}</div>
        </section>
      )}

      {vendorShared.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-heading">From your vendors</h3>
          <div className="space-y-2">{vendorShared.map((doc) => (
            <DocRow key={doc.id} doc={doc} token={token} onOpenFile={setViewerDoc} />
          ))}</div>
        </section>
      )}

      {coupleUploaded.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-heading">Your uploads</h3>
          <div className="space-y-2">{coupleUploaded.map((doc) => (
            <DocRow key={doc.id} doc={doc} token={token} onOpenFile={setViewerDoc} />
          ))}</div>
        </section>
      )}
    </div>
  );
}
