import Link from "next/link";

import { rowSentence, type RvpRow } from "@/lib/floor-plans/required-vs-placed";
import type { FloorPlanRequiredVsPlaced } from "@/lib/floor-plans/required-vs-placed-service";

const STATUS_CLASS: Record<RvpRow["status"], string> = {
  short: "text-amber-800",
  over: "text-muted-foreground",
  ok: "text-muted-foreground",
  not_ordered: "text-muted-foreground",
};

/**
 * Event Order quantities vs what is placed on this layout. Informational only:
 * placement is never blocked and nothing here changes the Event Order or bills.
 */
export function FloorPlanRequiredVsPlacedPanel({
  result,
  eventOrderHref,
}: {
  result: FloorPlanRequiredVsPlaced | null;
  eventOrderHref: string;
}) {
  if (!result || !result.hasEventOrder) return null;
  const ordered = result.rows.filter((r) => r.status !== "not_ordered");
  const extras = result.rows.filter((r) => r.status === "not_ordered");

  return (
    <section className="rounded-xl border border-border bg-card px-4 py-3 space-y-3" data-testid="floor-plan-required-vs-placed">
      <div className="space-y-0.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Event Order and layout comparison</p>
        <p className="text-xs text-muted-foreground" data-testid="floor-plan-rvp-scope">
          Compare the items on this Event Order with the furniture placed on this layout.{" "}
          {result.planSetup
            ? `Sections laid out on “${result.planSetup.name}” are counted.`
            : result.planOutsideSetups
              ? "This layout isn't part of a setup, so it's compared with the whole Event Order."
              : "Compared with the whole Event Order."}
          {" "}Only Event Order items linked to inventory are counted.
        </p>
        {result.comparedSectionNames.length > 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="floor-plan-rvp-sections">
            Sections counted: {result.comparedSectionNames.join(", ")}
          </p>
        ) : null}
      </div>

      {result.unmatchedSections.length > 0 ? (
        <p className="rounded-md border border-amber-300/60 bg-amber-50/60 px-3 py-2 text-xs text-amber-900" data-testid="floor-plan-rvp-unmatched">
          {result.unmatchedSections.map((s) => `“${s.name}”`).join(", ")}
          {result.unmatchedSections.length === 1 ? " doesn't" : " don't"} match a floor plan setup, so
          {result.unmatchedSections.length === 1 ? " its" : " their"} items count against every layout.{" "}
          <Link href={eventOrderHref} className="underline">Choose a setup on the Event Order</Link>.
        </p>
      ) : null}

      {ordered.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="floor-plan-rvp-empty">
          Nothing on the Event Order to compare with this layout yet.
        </p>
      ) : (
        <ul className="divide-y divide-border" data-testid="floor-plan-rvp-rows">
          {ordered.map((row) => (
            <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5 text-sm"
              data-testid="floor-plan-rvp-row" data-status={row.status} data-key={row.key}>
              <span className="text-foreground">{row.label}</span>
              <span className={STATUS_CLASS[row.status]}>{rowSentence(row)}{row.status === "ok" ? " ✓" : ""}</span>
            </li>
          ))}
        </ul>
      )}

      {extras.length > 0 ? (
        <div className="space-y-1" data-testid="floor-plan-rvp-extras-wrap">
          <p className="text-xs font-medium text-muted-foreground">Also on this layout</p>
          <ul className="space-y-0.5" data-testid="floor-plan-rvp-extras">
            {extras.map((row) => (
              <li key={row.key} className="text-xs text-muted-foreground" data-testid="floor-plan-rvp-extra">
                {row.label}: {rowSentence(row)}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Fine when you place tables or décor that are not separate Event Order lines.
          </p>
        </div>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Seats count the seats at tables plus chairs placed one by one. These notes are a planning
        reference for this layout only — they never block placement, change the Event Order, or bills.
        If this layout is marked Ready, the comparison below does not change its Ready status.
      </p>
    </section>
  );
}
