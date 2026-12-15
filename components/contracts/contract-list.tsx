"use client";

import * as React from "react";

import Link from "next/link";
import { FileText, Search } from "lucide-react";

import { ContractStatusBadge } from "@/components/contracts/contract-status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { formatContractDate } from "@/lib/contracts/constants";
import {
  CONTRACT_LIST_FILTERS,
  contractMatchesListFilter,
  contractMatchesWorkflowSearch,
  parseContractListFilter,
  type ContractListFilterKey,
  type ContractWorkflowListRow,
} from "@/lib/contracts/list-filters";
import {
  contractListPrimaryTitle,
  contractListSecondaryLabel,
} from "@/lib/contracts/list-identity";
import { formatVersionLabel } from "@/lib/contracts/version-lineage";

export function ContractList({
  contracts,
  initialFilter,
  today,
}: {
  contracts: ContractWorkflowListRow[];
  initialFilter?: string;
  /** Venue-local YYYY-MM-DD — All = current/upcoming; Past is its own pill. */
  today: string;
}) {
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<ContractListFilterKey>(
    () => parseContractListFilter(initialFilter),
  );

  const filtered = React.useMemo(() => {
    const q = query.toLowerCase();
    return contracts.filter((c) => {
      if (!contractMatchesListFilter(c, filter, today)) return false;
      return contractMatchesWorkflowSearch(c, q);
    });
  }, [contracts, query, filter, today]);

  return (
    <div className="space-y-4">
      <div className="htc-hospitality-toolbar space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contracts…"
              className="border-[color:var(--htc-border-warm)] bg-card pl-9"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CONTRACT_LIST_FILTERS.map(({ value, label }) => {
            const count = contracts.filter((c) => contractMatchesListFilter(c, value, today)).length;
            const active = filter === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${active ? "border-primary bg-primary text-primary-foreground" : "border-[color:var(--htc-border-warm)] bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"}`}
              >
                {label}
                <span className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-[color:var(--htc-canvas)] text-muted-foreground"}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {contracts.length === 0 && (
        <div className="htc-surface-guidance flex flex-col items-center justify-center rounded-xl border-dashed py-16 text-center">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <FileText className="h-5 w-5" />
          </span>
          <p className="font-heading text-lg font-medium text-heading">No contracts yet</p>
          <p className="mt-1 mb-4 text-sm text-muted-foreground">
            Create your first contract from a template.
          </p>
          <Button render={<Link href="/contracts/new" />}>+ New Contract</Button>
        </div>
      )}

      {contracts.length > 0 && filtered.length === 0 && (
        <div className="rounded-xl border border-dashed border-border py-10 text-center">
          <p className="text-sm text-muted-foreground">No contracts match your filters.</p>
          <Button variant="link" size="sm" className="mt-1" onClick={() => { setQuery(""); setFilter("all"); }}>Show all</Button>
        </div>
      )}

      {filtered.length > 0 && (
        <div className="htc-hospitality-table overflow-hidden">
          <ul className="divide-y divide-border sm:hidden">
            {filtered.map((contract) => {
              const href = `/contracts/${contract.id}?returnTo=${encodeURIComponent("/contracts")}`;
              return (
                <li key={contract.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <Link href={href} className="htc-record-link block text-sm font-medium">
                        {contractListPrimaryTitle(contract)}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {contractListSecondaryLabel(contract)}
                        {contract.listFamilySize > 1
                          ? ` · ${formatVersionLabel(contract.listVersionNumber)}`
                          : ""}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" className="shrink-0" render={<Link href={href} />}>
                      View →
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="whitespace-nowrap">
                      Event {contract.eventDate ? formatContractDate(contract.eventDate) : "—"}
                    </span>
                    <span className="whitespace-nowrap">
                      Created {formatContractDate(contract.createdAt.slice(0, 10))}
                    </span>
                  </div>
                  <ContractStatusBadge
                    status={contract.status}
                    executionOrigin={contract.executionOrigin}
                    venueSigned={contract.venueSigned}
                    requiredClientTotal={contract.requiredClientTotal}
                    requiredClientSigned={contract.requiredClientSigned}
                    expiresAt={contract.expiresAt}
                  />
                </li>
              );
            })}
          </ul>
          <div className="hidden sm:block overflow-x-auto">
            <Table className="min-w-[36rem]">
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead className="whitespace-nowrap">Event Date</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="whitespace-nowrap">Created</TableHead>
                  <TableHead className="w-16" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((contract) => {
                  const href = `/contracts/${contract.id}?returnTo=${encodeURIComponent("/contracts")}`;
                  return (
                  <TableRow key={contract.id} className="group">
                    <TableCell className="font-medium text-foreground">
                      <div className="flex flex-col gap-0.5">
                        <Link href={href} className="htc-record-link">
                          {contractListPrimaryTitle(contract)}
                        </Link>
                        <span className="text-xs font-normal text-muted-foreground">
                          {contractListSecondaryLabel(contract)}
                          {contract.listFamilySize > 1
                            ? ` · ${formatVersionLabel(contract.listVersionNumber)}`
                            : ""}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {contract.eventDate ? formatContractDate(contract.eventDate) : "—"}
                    </TableCell>
                    <TableCell>
                      <ContractStatusBadge
                        status={contract.status}
                        executionOrigin={contract.executionOrigin}
                        venueSigned={contract.venueSigned}
                        requiredClientTotal={contract.requiredClientTotal}
                        requiredClientSigned={contract.requiredClientSigned}
                        expiresAt={contract.expiresAt}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {formatContractDate(contract.createdAt.slice(0, 10))}
                    </TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm" render={<Link href={href} />}>View →</Button>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}
