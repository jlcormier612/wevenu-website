import Link from "next/link";

import { AddRelationshipForm } from "@/components/relationships/add-relationship-form";
import { ImportProspectsButton } from "@/components/relationships/import-prospects";
import { AutoArrivalBadge } from "@/components/relationships/auto-arrival-badge";
import { SalesPipelineBoard } from "@/components/relationships/sales-pipeline-board";
import {
  DataTable,
  PageHeader,
  Panel,
  StatusPill,
} from "@/components/shared/ui";
import {
  getBoardRelationships,
  getOpenTaskCount,
  getRelationship,
  getTeamMember,
} from "@/lib/data/store";
import { tickWorkflows } from "@/lib/program3/engine";
import { ensureProgram3Data } from "@/lib/program3/store";
import { actorCan } from "@/lib/program4/session";
import { ensureProgram4Data } from "@/lib/program4/store";
import {
  SALES_STAGE_COLUMNS,
  SALES_STAGE_LABELS,
  countAutoArrivalsForStage,
  deriveSalesStage,
  isInSalesView,
  isSalesAutoArrivalStage,
  type SalesStage,
} from "@/lib/sales-cs";
import { formatRelativeDay } from "@/lib/utils";
import {
  acknowledgeStageAutoArrivals,
  hasLiveRelationshipsSync,
} from "@shared/relationships";

export const metadata = { title: "Sales" };

function nextActionLabel(openTaskCount: number): string {
  if (openTaskCount <= 0) return "—";
  if (openTaskCount === 1) return "1 open task";
  return `${openTaskCount} open tasks`;
}

const STAGE_FILTERS: { label: string; value: SalesStage | "all" }[] = [
  { label: "All", value: "all" },
  ...SALES_STAGE_COLUMNS.map((c) => ({
    label: c.label,
    value: c.stage,
  })),
];

function isSalesStageFilter(value: string | undefined): value is SalesStage {
  return SALES_STAGE_COLUMNS.some((c) => c.stage === value);
}

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; view?: string; archived?: string }>;
}) {
  await ensureProgram4Data();
  await ensureProgram3Data();
  await tickWorkflows(getRelationship);

  const canEdit = await actorCan("edit_relationships");
  const params = await searchParams;
  const archivedView = params.archived === "1";
  const stageFilter = isSalesStageFilter(params.stage) ? params.stage : "all";
  const view = archivedView || params.view === "list" ? "list" : "pipeline";

  // Acknowledge filter chip / column stage so the highlight clears.
  if (
    stageFilter !== "all" &&
    isSalesAutoArrivalStage(stageFilter) &&
    hasLiveRelationshipsSync()
  ) {
    await acknowledgeStageAutoArrivals("sales", stageFilter).catch(() => null);
  }

  const all = getBoardRelationships({ archived: archivedView }).filter(isInSalesView);
  const archivedCount = archivedView
    ? all.length
    : getBoardRelationships({ archived: true }).filter(isInSalesView).length;

  const relationships =
    stageFilter === "all"
      ? all
      : all.filter((r) => deriveSalesStage(r) === stageFilter);

  const listHref =
    stageFilter === "all"
      ? "/sales?view=list"
      : `/sales?view=list&stage=${stageFilter}`;
  const pipelineHref =
    stageFilter === "all" ? "/sales" : `/sales?stage=${stageFilter}`;

  return (
    <div>
      <PageHeader
        eyebrow="Sales"
        title="Every venue, one record"
        description="From first inquiry to subscribed customer."
        action={
          canEdit ? (
            <div className="flex flex-wrap items-start gap-2">
              <ImportProspectsButton />
              <AddRelationshipForm />
            </div>
          ) : undefined
        }
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex max-w-full flex-wrap gap-2 overflow-x-auto pb-1">
          {STAGE_FILTERS.map((f) => {
            const active = stageFilter === f.value;
            const base = archivedView
              ? f.value === "all"
                ? "/sales?archived=1"
                : `/sales?archived=1&stage=${f.value}`
              : f.value === "all"
                ? view === "list"
                  ? "/sales?view=list"
                  : "/sales"
                : view === "list"
                  ? `/sales?view=list&stage=${f.value}`
                  : `/sales?stage=${f.value}`;
            const newCount =
              f.value !== "all"
                ? countAutoArrivalsForStage(
                    all.filter((r) => deriveSalesStage(r) === f.value),
                    f.value,
                    "sales",
                  )
                : 0;
            return (
              <Link
                key={f.value}
                href={base}
                className={active ? "ws-chip-active" : "ws-chip"}
              >
                {f.label}
                <AutoArrivalBadge count={newCount} active={active} />
              </Link>
            );
          })}
        </div>
        <div className="flex gap-2">
          <Link
            href={pipelineHref}
            className={!archivedView && view === "pipeline" ? "ws-chip-active" : "ws-chip"}
          >
            Pipeline
          </Link>
          <Link
            href={listHref}
            className={!archivedView && view === "list" ? "ws-chip-active" : "ws-chip"}
          >
            List
          </Link>
          <Link
            href="/sales?archived=1"
            className={archivedView ? "ws-chip-active" : "ws-chip"}
          >
            Archived{archivedCount > 0 ? ` (${archivedCount})` : ""}
          </Link>
        </div>
      </div>

      {archivedView ? (
        <p className="mb-4 text-sm ws-muted">
          Archived prospects are out of the active pipeline. Open one to read its history or restore it.
        </p>
      ) : null}

      {!archivedView && view === "pipeline" ? (
        <SalesPipelineBoard relationships={relationships} />
      ) : (
        <Panel>
          <div className="hidden md:block">
            <DataTable
              headers={[
                "Venue",
                "Stage",
                "Owner",
                "Next Action",
                "Updated",
              ]}
              emptyMessage={archivedView ? "No archived prospects" : "No relationships yet"}
              emptyHint={
                archivedView
                  ? "Archived prospects show up here and keep their history."
                  : "Rows appear when the first inquiry arrives. Columns stay ready."
              }
              rows={relationships.map((r) => {
                const assignee = getTeamMember(r.assignedTeamMemberId);
                const tasks = getOpenTaskCount(r.id);
                const stage = deriveSalesStage(r);
                return [
                  <div key={`${r.id}-venue`}>
                    <Link
                      href={`/relationships/${r.id}?from=sales`}
                      className="font-medium hover:text-[var(--htc-primary)]"
                    >
                      {r.venue.name}
                    </Link>
                    <p className="mt-0.5 text-xs ws-muted">
                      {r.venue.city}, {r.venue.state}
                    </p>
                  </div>,
                  <StatusPill key={`${r.id}-status`}>
                    {SALES_STAGE_LABELS[stage]}
                  </StatusPill>,
                  assignee?.name ?? "—",
                  nextActionLabel(tasks),
                  formatRelativeDay(r.updatedAt),
                ];
              })}
            />
          </div>

          <div className="space-y-3 md:hidden">
            {relationships.length === 0 ? (
              <div className="py-8 text-center">
                <p className="font-medium text-[var(--htc-text)]">
                  {archivedView ? "No archived prospects" : "No relationships yet"}
                </p>
                <p className="mt-1 text-sm ws-muted">
                  {archivedView
                    ? "Archived prospects show up here and keep their history."
                    : "Rows appear when the first inquiry arrives. Columns stay ready."}
                </p>
              </div>
            ) : (
              relationships.map((r) => {
                const assignee = getTeamMember(r.assignedTeamMemberId);
                const tasks = getOpenTaskCount(r.id);
                const stage = deriveSalesStage(r);
                return (
                  <article key={r.id} className="ws-pipeline-card">
                    <Link
                      href={`/relationships/${r.id}?from=sales`}
                      className="font-medium text-[var(--htc-text)] hover:text-[var(--htc-primary)]"
                    >
                      {r.venue.name}
                    </Link>
                    <p className="mt-1 text-xs ws-muted">
                      {r.venue.city}, {r.venue.state}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <StatusPill>{SALES_STAGE_LABELS[stage]}</StatusPill>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="ws-muted">Owner</dt>
                        <dd>{assignee?.name ?? "—"}</dd>
                      </div>
                      <div>
                        <dt className="ws-muted">Next Action</dt>
                        <dd>{nextActionLabel(tasks)}</dd>
                      </div>
                      <div>
                        <dt className="ws-muted">Updated</dt>
                        <dd>{formatRelativeDay(r.updatedAt)}</dd>
                      </div>
                    </dl>
                  </article>
                );
              })
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
