"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { Suspense } from "react";
import { toast } from "sonner";

import { saveQuickInventorySetupAction } from "@/app/(app)/library/inventory/quick-setup/actions";
import { useLibraryUnsavedGuard } from "@/components/library/use-library-unsaved-guard";
import { GuidedDestinationPanel } from "@/components/setup-hub/guided-destination-panel";
import { SetupHubReturnLink } from "@/components/setup-hub/phase-b1/setup-hub-return-link";
import { PageHeader } from "@/components/shell/module-placeholder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { QuickSetupRow } from "@/lib/inventory/quick-setup";
import { GUIDED_SETUP_RETURN_LABEL } from "@/lib/setup-hub/guided-resource-setup";
import { isSafeSetupHubReturnPath } from "@/lib/setup-hub/phase-b1-routes";

function rowStatus(row: QuickSetupRow): string {
  if (row.existingItemId) {
    if (row.existingQuantity != null && row.existingQuantity > 0) {
      return `${row.existingQuantity} on hand`;
    }
    return "Stock not tracked.";
  }
  return "Suggested item.";
}

function previousQtyLabel(row: QuickSetupRow): string {
  if (!row.existingItemId) return "New item";
  if (row.existingQuantity != null && row.existingQuantity > 0) return String(row.existingQuantity);
  return "Not tracked";
}

function QuickInventorySetupInner({
  rows,
  embedInStreamingShell = false,
}: {
  rows: QuickSetupRow[];
  embedInStreamingShell?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const fromGuided = params.get("from") === "setup-hub";

  const [quantities, setQuantities] = React.useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const row of rows) {
      init[row.key] =
        row.existingQuantity != null && row.existingQuantity > 0
          ? String(row.existingQuantity)
          : "";
    }
    return init;
  });
  const [reviewing, setReviewing] = React.useState(false);
  const [savedSummary, setSavedSummary] = React.useState<{
    updated: number;
    created: number;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const byCategory = React.useMemo(() => {
    const map = new Map<string, QuickSetupRow[]>();
    for (const row of rows) {
      const list = map.get(row.categoryName) ?? [];
      list.push(row);
      map.set(row.categoryName, list);
    }
    return [...map.entries()];
  }, [rows]);

  const pendingChanges = React.useMemo(() => {
    return rows
      .map((row) => {
        const raw = quantities[row.key] ?? "";
        const trimmed = raw.trim();
        if (trimmed === "") return null;
        const n = Number(trimmed);
        if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return null;
        if (row.existingItemId && row.existingQuantity === n) return null;
        return { row, quantity: n };
      })
      .filter((x): x is { row: QuickSetupRow; quantity: number } => Boolean(x));
  }, [rows, quantities]);

  const dirty = pendingChanges.length > 0 && !savedSummary;
  const { confirmLeave } = useLibraryUnsavedGuard(dirty);

  async function handleSave() {
    if (busy) return;
    setBusy(true);
    const changedOnly: Record<string, string> = {};
    for (const { row, quantity } of pendingChanges) {
      changedOnly[row.key] = String(quantity);
    }
    const result = await saveQuickInventorySetupAction({ quantities: changedOnly });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setSavedSummary({ updated: result.updated, created: result.created });
    setReviewing(false);
    router.refresh();
  }

  function continueGuided() {
    if (!confirmLeave()) return;
    const customReturn = params.get("setupReturn");
    if (isSafeSetupHubReturnPath(customReturn)) {
      router.push(customReturn);
      return;
    }
    router.push("/setup-hub/make-htc-yours/guided-resources?view=plan");
  }

  if (savedSummary) {
    const changed = savedSummary.updated + savedSummary.created;
    return (
      <div className="space-y-4 rounded-xl border border-border bg-card px-4 py-5" data-testid="quick-inv-success">
        <SetupHubReturnLink
          href="/setup-hub/make-htc-yours/guided-resources?view=plan"
          label={GUIDED_SETUP_RETURN_LABEL}
        />
        <h2 className="font-heading text-xl font-medium text-heading">Your inventory has been updated</h2>
        <p className="text-sm text-muted-foreground">
          Your inventory quantities have been saved. You can update them anytime in Available Inventory.
        </p>
        <p className="text-sm text-muted-foreground" data-testid="quick-inv-changed-count">
          {`${changed} item${changed === 1 ? "" : "s"} updated`}
        </p>
        <div className="flex flex-wrap gap-2">
          {fromGuided ? (
            <>
              <Button type="button" onClick={continueGuided} data-testid="quick-inv-continue-setup">
                Continue my setup
              </Button>
              <Button type="button" variant="outline" render={<Link href="/library/inventory" />}>
                Review my inventory
              </Button>
            </>
          ) : (
            <>
              <Button type="button" render={<Link href="/library/inventory" />} data-testid="quick-inv-view-inventory">
                View my inventory
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSavedSummary(null)}
                data-testid="quick-inv-continue-editing"
              >
                Continue editing quantities
              </Button>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-3 pt-1 text-sm">
          <Link href="/library/floor-plan-templates" className="text-primary underline-offset-2 hover:underline">
            Prepare room layouts
          </Link>
          <Link href="/library/offerings" className="text-primary underline-offset-2 hover:underline">
            Create client choices
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="quick-inventory-setup">
      {embedInStreamingShell ? null : (
        <>
          <SetupHubReturnLink
            href="/setup-hub/make-htc-yours/guided-resources?view=plan"
            label={GUIDED_SETUP_RETURN_LABEL}
            confirmLeave={confirmLeave}
          />
          <div className="htc-hospitality-heading htc-hospitality-intro-accent">
            <PageHeader
              title="Quick inventory setup"
              description="Enter the items you have available for events without adding them one at a time."
              actions={
                <Button variant="outline" render={<Link href="/library/inventory" />}>
                  Open full inventory
                </Button>
              }
            />
          </div>
        </>
      )}
      <GuidedDestinationPanel confirmLeave={confirmLeave} />

      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Enter the total quantity you have available, not the quantity needed for one event. Leave
          unchanged items blank or as they are.
        </p>
        <p className="text-xs text-muted-foreground">
          Items with no quantity set are not tracked for stock availability. Leave anything you
          don&apos;t provide blank.
        </p>
      </div>

      {!reviewing ? (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2" data-testid="quick-inv-category-jumps">
            {byCategory.map(([categoryName]) => (
              <a
                key={categoryName}
                href={`#quick-cat-${encodeURIComponent(categoryName)}`}
                className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-heading hover:bg-muted/40"
              >
                {categoryName}
              </a>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy || pendingChanges.length === 0}
              onClick={() => setReviewing(true)}
              data-testid="quick-inv-review"
            >
              Review changes
            </Button>
            <Button type="button" variant="outline" render={<Link href="/library/inventory/new" />}>
              Add my own item
            </Button>
            <Button
              type="button"
              variant="outline"
              render={<Link href="/setup-hub/bring-your-business?stage=planning&kind=inventory" />}
            >
              Import my list instead
            </Button>
          </div>

          <div className="hidden items-center justify-end px-1 text-xs font-medium text-muted-foreground sm:flex">
            <span className="w-24 text-right">Quantity</span>
          </div>

          {byCategory.map(([categoryName, catRows]) => (
            <section
              key={categoryName}
              id={`quick-cat-${encodeURIComponent(categoryName)}`}
              className="space-y-2 scroll-mt-24"
              data-testid={`quick-inv-cat-${categoryName}`}
            >
              <h3 className="text-sm font-semibold text-heading">{categoryName}</h3>
              <ul className="rounded-xl border border-border bg-card">
                {catRows.map((row) => (
                  <li
                    key={row.key}
                    className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-b-0 sm:min-h-14"
                    data-testid={`quick-inv-row-${row.key}`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-heading">{row.name}</p>
                      <p className="text-xs text-muted-foreground">{rowStatus(row)}</p>
                    </div>
                    <div className="shrink-0">
                      <label className="sr-only" htmlFor={`qty-${row.key}`}>
                        Quantity for {row.name}
                      </label>
                      <Input
                        id={`qty-${row.key}`}
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        placeholder="—"
                        className="h-9 w-24 text-sm"
                        value={quantities[row.key] ?? ""}
                        onChange={(e) =>
                          setQuantities((prev) => ({ ...prev, [row.key]: e.target.value }))
                        }
                        data-testid={`quick-inv-qty-${row.key}`}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy || pendingChanges.length === 0}
              onClick={() => setReviewing(true)}
            >
              Review changes
            </Button>
            <Button type="button" variant="outline" render={<Link href="/library/inventory/new" />}>
              Add my own item
            </Button>
            <Button
              type="button"
              variant="outline"
              render={<Link href="/setup-hub/bring-your-business?stage=planning&kind=inventory" />}
            >
              Import my list instead
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4" data-testid="quick-inv-review-panel">
          <div className="space-y-1">
            <h3 className="font-heading text-lg font-medium text-heading">
              Review your inventory changes
              {pendingChanges.length > 0 ? (
                <span className="ml-2 text-base font-normal text-muted-foreground" data-testid="quick-inv-review-count">
                  {pendingChanges.length} change{pendingChanges.length === 1 ? "" : "s"}
                </span>
              ) : null}
            </h3>
            <p className="text-sm text-muted-foreground">
              Check these quantities before saving. Items you haven&apos;t changed will stay as they are.
            </p>
          </div>
          {pendingChanges.length === 0 ? (
            <p className="text-sm text-muted-foreground">No quantity changes to save.</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {pendingChanges.map(({ row, quantity }) => (
                <li key={row.key} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                  <span className="text-heading">{row.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {row.existingItemId
                      ? `${previousQtyLabel(row)} → ${quantity}`
                      : `New item · ${quantity}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setReviewing(false)}>
              Back to editing
            </Button>
            <Button
              type="button"
              disabled={busy || pendingChanges.length === 0}
              onClick={handleSave}
              data-testid="quick-inv-save"
            >
              {busy ? "Saving…" : "Save quantities"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function QuickInventorySetup({
  rows,
  embedInStreamingShell = false,
}: {
  rows: QuickSetupRow[];
  title?: string;
  embedInStreamingShell?: boolean;
}) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
      <QuickInventorySetupInner rows={rows} embedInStreamingShell={embedInStreamingShell} />
    </Suspense>
  );
}
