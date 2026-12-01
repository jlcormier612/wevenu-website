"use client";

/**
 * Compact Available Inventory listing — grouped by category with search/filters.
 * Preserve archive, edit, and offer-as-choice actions.
 */

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Package } from "lucide-react";
import { toast } from "sonner";

import { setItemArchivedAction } from "@/app/(app)/library/inventory/actions";
import { LIBRARY_LABELS, archiveToggleLabel } from "@/components/library/labels";
import { LibraryArchivedSection } from "@/components/library/library-archived-section";
import {
  LibraryOverflowMenu,
  type LibraryOverflowItem,
} from "@/components/library/library-overflow-menu";
import { partitionArchived } from "@/components/library/partition-archived";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { InventoryItemWithCategory } from "@/lib/inventory/types";

function dimensions(item: InventoryItemWithCategory): string | null {
  const parts = [item.width, item.length, item.height].filter((v): v is number => v != null);
  if (parts.length === 0) return null;
  return [item.width, item.length, item.height].map((v) => (v != null ? `${v}"` : "—")).join(" × ");
}

function quantityLabel(item: InventoryItemWithCategory): string {
  if ((item.quantityAvailable ?? 0) <= 0) return "Stock not tracked";
  return `${item.quantityAvailable} on hand`;
}

function offerAsChoiceHref(itemId: string, fromGuided: boolean, setupReturn: string | null, setupReturnLabel: string | null) {
  const url = new URL("/library/offerings", "https://htc.invalid");
  url.searchParams.set("fromInventory", itemId);
  if (fromGuided) {
    url.searchParams.set("from", "setup-hub");
    if (setupReturn) url.searchParams.set("setupReturn", setupReturn);
    if (setupReturnLabel) url.searchParams.set("setupReturnLabel", setupReturnLabel);
  }
  return `${url.pathname}${url.search}`;
}

function InventoryRow({
  item,
  busy,
  onArchiveToggle,
  fromGuided,
  setupReturn,
  setupReturnLabel,
}: {
  item: InventoryItemWithCategory;
  busy: boolean;
  onArchiveToggle: () => void;
  fromGuided: boolean;
  setupReturn: string | null;
  setupReturnLabel: string | null;
}) {
  const dims = dimensions(item);
  const overflowItems: LibraryOverflowItem[] = [
    { id: "edit", label: LIBRARY_LABELS.edit, href: `/library/inventory/${item.id}/edit` },
    {
      id: "offer-as-choice",
      label: "Offer as a client choice",
      href: offerAsChoiceHref(item.id, fromGuided, setupReturn, setupReturnLabel),
    },
    {
      id: "archive",
      label: archiveToggleLabel(item.isArchived),
      onClick: onArchiveToggle,
      separatorBefore: true,
    },
  ];

  return (
    <li
      className="flex flex-col gap-2 border-b border-border px-3 py-2.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
      data-testid={`inventory-row-${item.id}`}
    >
      <div className="flex min-w-0 items-start gap-3">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.imageUrl}
            alt=""
            className="h-12 w-12 shrink-0 rounded-md border border-border/60 object-cover"
          />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-dashed border-border/60 text-muted-foreground">
            <Package className="h-4 w-4" aria-hidden />
          </div>
        )}
        <div className="min-w-0">
          <p className="text-sm font-medium text-heading">{item.name}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {item.availableForFloorPlans ? (
              <Badge variant="accent" className="text-[10px]">
                Floor Plans
              </Badge>
            ) : null}
            {dims ? <span className="text-xs text-muted-foreground">{dims}</span> : null}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:shrink-0">
        <span
          className="text-sm text-muted-foreground"
          data-testid={`inventory-qty-${item.id}`}
          data-tracked={(item.quantityAvailable ?? 0) > 0 ? "true" : "false"}
        >
          {quantityLabel(item)}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          render={<Link href={`/library/inventory/${item.id}/edit`} />}
        >
          Edit
        </Button>
        <LibraryOverflowMenu items={overflowItems} pending={busy} />
      </div>
    </li>
  );
}

function InventoryLibrarySectionInner({ initialItems }: { initialItems: InventoryItemWithCategory[] }) {
  const params = useSearchParams();
  const fromGuided = params.get("from") === "setup-hub";
  const setupReturn = params.get("setupReturn");
  const setupReturnLabel = params.get("setupReturnLabel");

  const [items, setItems] = React.useState(initialItems);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [stockFilter, setStockFilter] = React.useState<"all" | "tracked" | "untracked">("all");

  React.useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  async function handleArchiveToggle(id: string, isArchived: boolean) {
    setBusyId(id);
    const result = await setItemArchivedAction(id, !isArchived);
    setBusyId(null);
    if (result.ok) {
      setItems((prev) => prev.map((i) => (i.id === id ? { ...i, isArchived: !isArchived } : i)));
      toast.success(isArchived ? "Item restored." : "Item archived.");
    } else {
      toast.error(result.message ?? "Something went wrong.");
    }
  }

  const categories = React.useMemo(() => {
    const names = new Set<string>();
    for (const item of items) {
      if (!item.isArchived && item.categoryName) names.add(item.categoryName);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredActive = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (item.isArchived) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      if (category !== "all" && (item.categoryName ?? "") !== category) return false;
      const tracked = (item.quantityAvailable ?? 0) > 0;
      if (stockFilter === "tracked" && !tracked) return false;
      if (stockFilter === "untracked" && tracked) return false;
      return true;
    });
  }, [items, query, category, stockFilter]);

  const grouped = React.useMemo(() => {
    const map = new Map<string, InventoryItemWithCategory[]>();
    for (const item of filteredActive) {
      const key = item.categoryName?.trim() || "Other";
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [filteredActive]);

  const { archived } = React.useMemo(
    () => partitionArchived(items, (i) => i.isArchived),
    [items],
  );

  if (items.length === 0) {
    return (
      <div className="htc-surface-guidance rounded-xl border-dashed py-10 text-center space-y-3">
        <Package className="mx-auto h-8 w-8 text-muted-foreground" />
        <p className="text-sm font-medium text-heading">No inventory yet</p>
        <p className="text-xs text-muted-foreground">
          Tables, chairs, decor, and anything else you reuse across bookings.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="inventory-library-section">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center" data-testid="inventory-filters">
        <Input
          type="search"
          placeholder="Search by item name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-9 sm:max-w-xs"
          data-testid="inventory-search"
        />
        <select
          className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          data-testid="inventory-category-filter"
          aria-label="Filter by category"
        >
          <option value="all">All categories</option>
          {categories.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          className="h-9 rounded-md border border-border bg-card px-2 text-sm"
          value={stockFilter}
          onChange={(e) => setStockFilter(e.target.value as typeof stockFilter)}
          data-testid="inventory-stock-filter"
          aria-label="Filter by stock tracking"
        >
          <option value="all">All items</option>
          <option value="tracked">Tracked stock</option>
          <option value="untracked">Stock not tracked</option>
        </select>
      </div>

      {grouped.length === 0 ? (
        <p className="text-sm text-muted-foreground">No items match these filters.</p>
      ) : (
        grouped.map(([categoryName, catItems]) => (
          <section key={categoryName} className="space-y-2" data-testid={`inventory-cat-${categoryName}`}>
            <h3 className="text-sm font-semibold text-heading">{categoryName}</h3>
            <ul className="rounded-xl border border-border bg-card">
              {catItems.map((item) => (
                <InventoryRow
                  key={item.id}
                  item={item}
                  busy={busyId === item.id}
                  onArchiveToggle={() => handleArchiveToggle(item.id, item.isArchived)}
                  fromGuided={fromGuided}
                  setupReturn={setupReturn}
                  setupReturnLabel={setupReturnLabel}
                />
              ))}
            </ul>
          </section>
        ))
      )}

      <LibraryArchivedSection count={archived.length}>
        <ul className="rounded-xl border border-border bg-card">
          {archived.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 border-b border-border px-3 py-2.5 last:border-b-0"
            >
              <span className="text-sm text-muted-foreground">{item.name}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyId === item.id}
                onClick={() => handleArchiveToggle(item.id, item.isArchived)}
              >
                Restore
              </Button>
            </li>
          ))}
        </ul>
      </LibraryArchivedSection>
    </div>
  );
}

export function InventoryLibrarySection({ initialItems }: { initialItems: InventoryItemWithCategory[] }) {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Loading inventory…</p>}>
      <InventoryLibrarySectionInner initialItems={initialItems} />
    </Suspense>
  );
}
