"use client";

/**
 * Work Package R1 — the one date-range control every report page shares
 * (brief §68: not "From/To" on one report and "Period" on another). Drives
 * the URL's own `range`/`from`/`to` search params — each report page is a
 * Server Component that reads those directly, so changing the range here
 * re-fetches real server data for whichever report is currently open, and
 * the range survives navigating between report tabs (ReportTabs preserves
 * the current search params on every tab link).
 *
 * Period changes use a full document navigation (not soft router.push alone).
 * Soft client navigations previously updated this control's optimistic label
 * to "This Year" while Overview/Sales bodies stayed on This Month — Oehme
 * showed 6 December leads under a Jan–Dec header despite 206 inquiry-dated
 * leads across 2026.
 */
import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DATE_RANGE_PRESETS,
  reportingPeriodHref,
  resolveDateRangeFromParams,
  type DateRangePreset,
} from "@/lib/reporting/date-range";
import { SaveReportButton } from "@/components/reporting/save-report-button";

export function DateRangeControl({ current, label }: { current: DateRangePreset; label: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Live URL wins over server props so the Select matches the address bar
  // even if a parent RSC prop is briefly stale during tab switches.
  const live = resolveDateRangeFromParams({
    range: searchParams.get("range") ?? current,
    from: searchParams.get("from") ?? undefined,
    to: searchParams.get("to") ?? undefined,
  });
  const activePreset = live.preset;
  const activeLabel = searchParams.get("range") ? live.label : label;
  // Work Package R3 — a real bug fixed here: this component isn't remounted
  // when navigating between reports (same position in the layout tree), so
  // storing "is custom range open" and the from/to input values in
  // useState — initialized once from props/searchParams — went stale the
  // moment the venue navigated somewhere that changed the range *without*
  // going through this component's own Select/Apply handlers (e.g. an
  // Overview ComparisonCard linking straight to "/reporting/sales" with no
  // range params, right after having set a Custom Range). `customOpen` is
  // now derived from the live URL every render, never stored; the from/to
  // inputs stay in sync via the effect below, keyed to the actual URL params.
  const customOpen = activePreset === "custom";
  const [customFrom, setCustomFrom] = React.useState(searchParams.get("from") ?? "");
  const [customTo, setCustomTo] = React.useState(searchParams.get("to") ?? "");

  React.useEffect(() => {
    setCustomFrom(searchParams.get("from") ?? "");
    setCustomTo(searchParams.get("to") ?? "");
  }, [searchParams]);

  function applyPreset(preset: DateRangePreset) {
    if (!preset) return;
    // Full navigation so every report Server Component re-reads searchParams
    // and recomputes metrics for the selected window. Soft push left bodies
    // on the previous month while this control looked updated.
    window.location.assign(reportingPeriodHref(pathname, searchParams, preset));
  }

  function applyCustom() {
    if (!customFrom || !customTo) return;
    window.location.assign(
      reportingPeriodHref(pathname, searchParams, "custom", {
        from: customFrom,
        to: customTo,
      }),
    );
  }

  return (
    <div
      className="htc-hospitality-filter flex flex-wrap items-center gap-2"
      data-htc-phase10="reporting-date-toolbar"
    >
      <Select
        value={activePreset}
        onValueChange={(v) => {
          if (typeof v !== "string" || !v) return;
          applyPreset(v as DateRangePreset);
        }}
        items={DATE_RANGE_PRESETS}
      >
        <SelectTrigger className="w-40" aria-label="Date range">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DATE_RANGE_PRESETS.map((p) => (
            <SelectItem key={p.value} value={p.value}>
              {p.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {customOpen && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            type="date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="h-9 w-36 text-sm"
            aria-label="Start date"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <Input
            type="date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
            className="h-9 w-36 text-sm"
            aria-label="End date"
          />
          <Button type="button" size="sm" onClick={applyCustom} disabled={!customFrom || !customTo}>
            Apply
          </Button>
        </div>
      )}
      {/* Brief §13 — the active window is always spelled out, never left for the venue to infer from a preset name alone. */}
      <span className="text-sm text-muted-foreground">Showing {activeLabel}</span>
      <SaveReportButton
        pathname={pathname}
        preset={activePreset}
        customFrom={customFrom || undefined}
        customTo={customTo || undefined}
      />
    </div>
  );
}
