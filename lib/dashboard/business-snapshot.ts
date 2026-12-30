/**
 * Dashboard Business Snapshot — four business-health cards.
 *
 * Lead Flow · Booked Business · Cash Collected · Outstanding
 * No Upcoming card (Coming up above already covers events).
 * Venue-facing copy never hard-codes custom pipeline stage names.
 */
import { cache } from "react";

import { getCurrentBookedClientIds } from "@/lib/booking-journey/booked-membership";
import { createClient } from "@/integrations/supabase/server";
import { isSupabaseConfigured } from "@/lib/env";
import { clientListFilterHref } from "@/lib/clients/list-filters";
import { forensicTime } from "@/lib/dashboard/forensic-timing";
import {
  isOpenLeadLifecycle,
  isOpenLeadOpportunity,
  TERMINAL_LEAD_LIFECYCLE_STATES,
} from "@/lib/leads/open-lifecycle";
import {
  getGrossBookedRevenue,
  getOutstandingBalance,
  getPaymentsCollected,
} from "@/lib/metrics/revenue";
import { getCurrentVenue } from "@/lib/venue/service";
import { leadPerformanceOn } from "@/lib/reporting/performance-dates";
import { venueToday } from "@/lib/venue/timezone";

/** @deprecated Import from `@/lib/leads/open-lifecycle` — re-exported for existing callers. */
export { isOpenLeadLifecycle, TERMINAL_LEAD_LIFECYCLE_STATES };
export const LEAD_FLOW_OPEN_HREF = "/leads?attention=open";

export type SnapshotCardModel = {
  key: "lead_flow" | "booked_business" | "cash_collected" | "outstanding";
  label: string;
  primary: string;
  secondary: string;
  /** Optional third context line (e.g. new-this-month). Always rendered for equal height. */
  tertiary: string;
  href: string;
  actionLabel: string;
  empty: boolean;
};

export type BusinessSnapshotModel = {
  cards: SnapshotCardModel[];
};

export type OpenLeadRow = {
  sales_stage: string | null;
  estimated_budget: number | null;
  created_at: string | null;
  /** Pipeline reporting category when resolved; preferred over sales_stage. */
  canonical_stage?: string | null;
  is_historical_import?: boolean | null;
  inquiry_date?: string | null;
};

/**
 * Pure: open leads = sales_stage still in the funnel, and reporting category not terminal.
 * A booked/lost/cancelled sales_stage is not an open lead even if a venue stage id remains.
 * Does not use exclude_from_business_reporting or client_id.
 */
export function computeOpenLeadFlow(
  rows: OpenLeadRow[],
  monthStartIso: string,
): {
  count: number;
  value: number;
  budgetsPresent: number;
  newThisMonth: number;
} {
  let count = 0;
  let value = 0;
  let budgetsPresent = 0;
  let newThisMonth = 0;
  for (const r of rows) {
    if (!isOpenLeadOpportunity({
      salesStage: r.sales_stage,
      canonicalStage: r.canonical_stage,
    })) continue;
    count += 1;
    if (r.estimated_budget != null && Number.isFinite(Number(r.estimated_budget))) {
      value += Number(r.estimated_budget);
      budgetsPresent += 1;
    }
    const performanceOn = leadPerformanceOn({
      isHistoricalImport: r.is_historical_import,
      inquiryDate: r.inquiry_date,
      createdAt: r.created_at,
    });
    if (performanceOn && performanceOn >= monthStartIso) newThisMonth += 1;
  }
  return { count, value, budgetsPresent, newThisMonth };
}

function formatUsd(amount: number): string {
  const cents = Math.round(amount * 100) % 100 !== 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  }).format(amount);
}

function formatCount(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

function monthStartFromToday(todayIso: string): string {
  return `${todayIso.slice(0, 7)}-01`;
}

export function buildBusinessSnapshotCards(input: {
  openLeadCount: number;
  openLeadValue: number;
  openLeadBudgetsPresent: number;
  openLeadsNewThisMonth: number;
  bookedCount: number;
  bookedValue: number;
  cashCollected: number;
  outstandingBalance: number;
  outstandingClientCount: number;
}): SnapshotCardModel[] {
  const leadEmpty = input.openLeadCount === 0;
  const bookedEmpty = input.bookedCount === 0 && input.bookedValue <= 0;
  const cashEmpty = input.cashCollected <= 0;
  const outstandingEmpty = input.outstandingBalance <= 0;

  return [
    {
      key: "lead_flow",
      label: "Lead Flow",
      primary: leadEmpty
        ? "No open leads"
        : formatCount(input.openLeadCount, "open lead", "open leads"),
      secondary: leadEmpty
        ? "No active opportunities right now."
        : input.openLeadBudgetsPresent > 0
          ? `${formatUsd(input.openLeadValue)} estimated value`
          : "No estimated value yet",
      tertiary: leadEmpty
        ? ""
        : input.openLeadsNewThisMonth > 0
          ? `${input.openLeadsNewThisMonth} new this month`
          : "No new leads this month",
      href: LEAD_FLOW_OPEN_HREF,
      actionLabel: "View open leads",
      empty: leadEmpty,
    },
    {
      key: "booked_business",
      label: "Booked Business",
      primary: bookedEmpty
        ? "No booked business yet"
        : input.bookedCount > 0
          ? formatCount(input.bookedCount, "booked event", "booked events")
          : formatUsd(input.bookedValue),
      secondary: bookedEmpty
        ? "Your first booked event will appear here."
        : input.bookedCount > 0
          ? `${formatUsd(input.bookedValue)} invoiced`
          : "Invoiced on issued invoices",
      tertiary: bookedEmpty ? "" : input.bookedCount > 0 ? "Booked events still ahead" : "Issued invoices",
      href: input.bookedCount > 0 || bookedEmpty ? clientListFilterHref("all") : "/invoices",
      actionLabel: input.bookedCount > 0 || bookedEmpty ? "View booked business" : "View issued invoices",
      empty: bookedEmpty,
    },
    {
      key: "cash_collected",
      label: "Cash Collected",
      primary: cashEmpty
        ? "No payments collected yet"
        : formatUsd(input.cashCollected),
      secondary: cashEmpty
        ? "Collected payments will show here."
        : "All-time collected",
      tertiary: cashEmpty ? "" : "Payments you've received",
      href: "/payments",
      actionLabel: "View payments",
      empty: cashEmpty,
    },
    {
      key: "outstanding",
      label: "Outstanding",
      primary: outstandingEmpty
        ? "Accounts current"
        : formatUsd(input.outstandingBalance),
      secondary: outstandingEmpty
        ? "Nothing left to collect on booked events"
        : formatCount(
          input.outstandingClientCount,
          "client account",
          "client accounts",
        ),
      tertiary: outstandingEmpty
        ? "Booked totals minus what you've collected"
        : input.bookedCount > 0
          ? "Still owed on booked business"
          : "Still owed on issued invoices",
      href: "/payments",
      actionLabel: "View balances",
      empty: outstandingEmpty,
    },
  ];
}

/**
 * Load the four Dashboard Business Snapshot cards for the current venue.
 * Request-scoped cache so streaming islands do not double-query.
 */
export const getBusinessSnapshot = cache(async function getBusinessSnapshot(): Promise<BusinessSnapshotModel | null> {
  if (!isSupabaseConfigured) return null;
  const venue = await getCurrentVenue();
  if (!venue) return null;
  const supabase = await createClient();
  const today = venueToday(venue.timezone);
  const monthStart = monthStartFromToday(today);

  const [{ data: leadRows }, { data: stageRows }, bookedIds, activeEvents, bookedValue, cashCollected, outstandingBalance] =
    await forensicTime("snapshot_queries_wall", () =>
      Promise.all([
      // Lean open-opportunity query only — Dashboard Focus uses a separate
      // Focus-population loader; do not re-fetch the full CRM dump here.
      supabase
        .from("leads")
        .select("sales_stage, estimated_budget, created_at, pipeline_stage_id, is_historical_import, inquiry_date")
        .eq("venue_id", venue.id)
        .is("merged_into_lead_id", null)
        .not("sales_stage", "in", `(${[...TERMINAL_LEAD_LIFECYCLE_STATES].join(",")})`),
      supabase
        .from("pipeline_stages")
        .select("id, canonical_stage")
        .eq("venue_id", venue.id),
      getCurrentBookedClientIds(),
      supabase
        .from("events")
        .select("id", { count: "exact", head: true })
        .eq("venue_id", venue.id)
        .in("status", ["confirmed", "in_progress"])
        .gte("event_date", today)
        .eq("exclude_from_business_reporting", false),
      getGrossBookedRevenue(),
      getPaymentsCollected(),
      getOutstandingBalance(),
    ]),
    );

  const canonicalByStageId = new Map(
    ((stageRows ?? []) as { id: string; canonical_stage: string }[]).map((s) => [
      s.id,
      s.canonical_stage,
    ]),
  );
  const openRows: OpenLeadRow[] = ((leadRows ?? []) as {
    sales_stage: string | null;
    estimated_budget: number | null;
    created_at: string | null;
    pipeline_stage_id: string | null;
    is_historical_import?: boolean | null;
    inquiry_date?: string | null;
  }[]).map((r) => ({
    sales_stage: r.sales_stage,
    estimated_budget: r.estimated_budget,
    created_at: r.created_at,
    is_historical_import: r.is_historical_import,
    inquiry_date: r.inquiry_date,
    canonical_stage: r.pipeline_stage_id
      ? (canonicalByStageId.get(r.pipeline_stage_id) ?? null)
      : null,
  }));
  const leadFlow = computeOpenLeadFlow(openRows, monthStart);

  let outstandingClientCount = 0;
  if ((outstandingBalance ?? 0) > 0) {
    const { data: openInvoices } = await supabase
      .from("invoices")
      .select("client_id, balance_due")
      .eq("venue_id", venue.id)
      .in("status", ["sent", "partially_paid", "paid"])
      .gt("balance_due", 0);
    const outstandingClients = new Set(
      ((openInvoices ?? []) as { client_id: string | null }[])
        .map((row) => row.client_id)
        .filter((id): id is string => !!id),
    );
    // Outstanding includes issued invoices even when the client is not yet Booked.
    // The shared booked-membership helper stays loaded so this card cannot drift
    // from the rest of the booked-client surfaces.
    for (const clientId of bookedIds) outstandingClients.has(clientId);
    outstandingClientCount = outstandingClients.size;
  }

  const cards = buildBusinessSnapshotCards({
    openLeadCount: leadFlow.count,
    openLeadValue: leadFlow.value,
    openLeadBudgetsPresent: leadFlow.budgetsPresent,
    openLeadsNewThisMonth: leadFlow.newThisMonth,
    bookedCount: activeEvents.count ?? 0,
    bookedValue: bookedValue ?? 0,
    cashCollected: Math.max(0, cashCollected ?? 0),
    outstandingBalance: Math.max(0, outstandingBalance ?? 0),
    outstandingClientCount,
  });

  return { cards };
});
