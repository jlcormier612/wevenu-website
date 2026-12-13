"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  deletePlanningTipAction,
  upsertPlanningTipAction,
} from "@/app/(app)/guide/tips-actions";
import { librarySavedToastMessage } from "@/components/library/use-library-unsaved-guard";
import type { PlanningTip, PlanningTipAudience } from "@/lib/planning-tips/types";

const BORDER = "#E8E2DB";
const TAUPE = "#8C8075";

const AUDIENCE_OPTIONS: { value: PlanningTipAudience; label: string }[] = [
  { value: "clients", label: "Clients only" },
  { value: "guests", label: "Guests only" },
  { value: "both", label: "Clients and guests" },
];

function TipEditorCard({
  tip,
  onSaved,
  onDeleted,
}: {
  tip: PlanningTip;
  onSaved: (tip: PlanningTip) => void;
  onDeleted: (id: string) => void;
}) {
  const [open, setOpen] = React.useState(!tip.published);
  const [category, setCategory] = React.useState(tip.category);
  const [title, setTitle] = React.useState(tip.title);
  const [body, setBody] = React.useState(tip.body);
  const [published, setPublished] = React.useState(tip.published);
  const [audience, setAudience] = React.useState<PlanningTipAudience>(tip.audience);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setCategory(tip.category);
    setTitle(tip.title);
    setBody(tip.body);
    setPublished(tip.published);
    setAudience(tip.audience);
  }, [tip]);

  async function save() {
    setSaving(true);
    const result = await upsertPlanningTipAction({
      id: tip.id,
      category,
      title,
      body,
      published,
      audience,
      sortOrder: tip.sortOrder,
    });
    setSaving(false);
    if (!result.ok || !result.tip) {
      toast.error(result.error ?? "Could not save tip.");
      return;
    }
    onSaved(result.tip);
    toast.success(librarySavedToastMessage());
  }

  async function remove() {
    if (!window.confirm("Delete this tip? This cannot be undone.")) return;
    setSaving(true);
    const result = await deletePlanningTipAction(tip.id);
    setSaving(false);
    if (!result.ok) {
      toast.error(result.error ?? "Could not delete tip.");
      return;
    }
    onDeleted(tip.id);
    toast.success("Tip deleted.");
  }

  return (
    <div className="rounded-xl border overflow-hidden" style={{ borderColor: BORDER }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-start justify-between gap-3 px-3 py-3 text-left bg-card"
      >
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium truncate text-foreground">{tip.title || "Untitled tip"}</p>
          <p className="text-[11px]" style={{ color: TAUPE }}>
            {tip.category || "General"}
            {" · "}
            {tip.published ? "Published" : "Draft"}
            {" · "}
            {AUDIENCE_OPTIONS.find((o) => o.value === tip.audience)?.label ?? "Clients only"}
          </p>
        </div>
        {open
          ? <ChevronUp className="h-4 w-4 shrink-0 mt-0.5" style={{ color: TAUPE }} />
          : <ChevronDown className="h-4 w-4 shrink-0 mt-0.5" style={{ color: TAUPE }} />}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3 border-t" style={{ borderColor: BORDER }}>
          <label className="block space-y-1 pt-3">
            <span className="text-[11px] font-medium" style={{ color: TAUPE }}>Category</span>
            <input
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
              style={{ borderColor: BORDER }}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="e.g. Vendors, Timeline, Day-of"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium" style={{ color: TAUPE }}>Title</span>
            <input
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
              style={{ borderColor: BORDER }}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short tip title"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium" style={{ color: TAUPE }}>Tip</span>
            <textarea
              className="w-full rounded-lg border bg-background px-3 py-2 text-sm min-h-[120px]"
              style={{ borderColor: BORDER }}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Long advice is fine — clients open this tip to read it."
            />
          </label>
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={published}
                onChange={(e) => setPublished(e.target.checked)}
              />
              Published
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-[11px]" style={{ color: TAUPE }}>Who sees it</span>
              <select
                className="rounded-lg border bg-background px-2 py-1.5 text-sm"
                style={{ borderColor: BORDER }}
                value={audience}
                onChange={(e) => setAudience(e.target.value as PlanningTipAudience)}
              >
                {AUDIENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void remove()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 text-xs text-destructive hover:underline disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="rounded-lg px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              style={{ background: "var(--venue-primary, #5B7C6E)" }}
            >
              {saving ? "Saving…" : "Save tip"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function PlanningTipsEditor({ initialTips }: { initialTips: PlanningTip[] }) {
  const [tips, setTips] = React.useState(initialTips);
  const [adding, setAdding] = React.useState(false);

  React.useEffect(() => {
    setTips(initialTips);
  }, [initialTips]);

  async function addTip() {
    setAdding(true);
    const result = await upsertPlanningTipAction({
      category: "General",
      title: "New tip",
      body: "",
      published: false,
      audience: "clients",
      sortOrder: tips.length,
    });
    setAdding(false);
    if (!result.ok || !result.tip) {
      toast.error(result.error ?? "Could not add tip.");
      return;
    }
    setTips((prev) => [...prev, result.tip!]);
    toast.success("Draft tip added — edit and publish when ready.");
  }

  const publishedClientCount = tips.filter(
    (t) => t.published && (t.audience === "clients" || t.audience === "both"),
  ).length;

  return (
    <section className="space-y-3 rounded-2xl border bg-card p-4 sm:p-5" style={{ borderColor: BORDER }}>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-base leading-none">💡</span>
            <h2 className="text-sm font-semibold text-foreground">Planning tips</h2>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: TAUPE }}>
            Long advice by category for your clients — accordion in their portal so the page stays scannable.
            Drafts stay here until you publish. Leave empty and clients never see a Tips section.
          </p>
          <p className="text-[11px]" style={{ color: TAUPE }}>
            {publishedClientCount === 0
              ? "No published client tips yet — Tips is hidden in the portal."
              : `${publishedClientCount} published tip${publishedClientCount === 1 ? "" : "s"} visible to clients.`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void addTip()}
          disabled={adding}
          className="inline-flex items-center gap-1.5 shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"
          style={{ borderColor: BORDER }}
        >
          <Plus className="h-3.5 w-3.5" />
          Add tip
        </button>
      </div>

      {tips.length === 0 ? (
        <p className="text-sm py-4 text-center" style={{ color: TAUPE }}>
          No tips yet. Add one when you have advice to share — nothing shows to clients until you publish.
        </p>
      ) : (
        <div className="space-y-2">
          {tips.map((tip) => (
            <TipEditorCard
              key={tip.id}
              tip={tip}
              onSaved={(next) => setTips((prev) => prev.map((t) => (t.id === next.id ? next : t)))}
              onDeleted={(id) => setTips((prev) => prev.filter((t) => t.id !== id))}
            />
          ))}
        </div>
      )}
    </section>
  );
}
