"use client";

import * as React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import { groupPlanningTipsByCategory } from "@/lib/planning-tips/filters";
import type { PlanningTipCategoryGroup, PublishedPlanningTip } from "@/lib/planning-tips/types";

const SAGE = "var(--venue-primary)";
const TAUPE = "#8C8075";
const BORDER = "#E8E2DB";

function TipAccordionItem({
  tip,
  open,
  onToggle,
}: {
  tip: PublishedPlanningTip;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="w-full rounded-xl border border-border/60 bg-card overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full flex items-start justify-between gap-3 px-3 py-3 text-left"
      >
        <p className="text-sm font-medium leading-snug" style={{ color: "#2D2A28" }}>
          {tip.title}
        </p>
        {open
          ? <ChevronUp className="h-4 w-4 shrink-0 mt-0.5" style={{ color: TAUPE }} />
          : <ChevronDown className="h-4 w-4 shrink-0 mt-0.5" style={{ color: TAUPE }} />}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-0">
          <p className="text-sm leading-relaxed whitespace-pre-line" style={{ color: "#4A4440" }}>
            {tip.body}
          </p>
        </div>
      )}
    </div>
  );
}

export function PlanningTipsSection({ token }: { token: string }) {
  const [groups, setGroups] = React.useState<PlanningTipCategoryGroup[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [openKey, setOpenKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/portal/planning-tips?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((d: { tips?: PublishedPlanningTip[]; groups?: PlanningTipCategoryGroup[] }) => {
        if (cancelled) return;
        if (Array.isArray(d.groups) && d.groups.length > 0) {
          setGroups(d.groups);
        } else if (Array.isArray(d.tips)) {
          setGroups(groupPlanningTipsByCategory(d.tips));
        } else {
          setGroups([]);
        }
      })
      .catch(() => {
        if (!cancelled) setGroups([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="space-y-3 py-6">
        <p className="text-sm" style={{ color: TAUPE }}>Loading tips…</p>
      </div>
    );
  }

  if (groups.length === 0) {
    // Nav should already hide Tips when empty; keep a quiet fallback for deep links.
    return null;
  }

  return (
    <div className="space-y-6" data-testid="planning-tips-section">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold" style={{ color: SAGE }}>Planning tips</h2>
        <p className="text-sm" style={{ color: TAUPE }}>
          Advice from your venue — open a tip to read more.
        </p>
      </div>

      {groups.map((group) => (
        <section key={group.category} className="space-y-2">
          <div className="flex items-center gap-2 pb-1" style={{ borderBottom: `1px solid ${BORDER}` }}>
            <h3 className="text-sm font-semibold" style={{ color: SAGE }}>{group.category}</h3>
          </div>
          <div className="space-y-2">
            {group.tips.map((tip) => {
              const key = tip.id;
              return (
                <TipAccordionItem
                  key={key}
                  tip={tip}
                  open={openKey === key}
                  onToggle={() => setOpenKey(openKey === key ? null : key)}
                />
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
