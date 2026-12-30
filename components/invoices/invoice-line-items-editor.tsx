"use client";

import * as React from "react";

import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { useRouter } from "next/navigation";

import {
  addLineItemAction,
  removeLineItemAction,
  reviseIssuedInvoiceAddLineAction,
  reviseIssuedInvoiceRemoveLineAction,
  reviseIssuedInvoiceUpdateLineAction,
} from "@/app/(app)/invoices/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useSyncedState } from "@/lib/hooks/use-synced-state";
import { formatCurrency, LINE_ITEM_TYPES } from "@/lib/invoices/constants";
import { defaultTaxRateInput } from "@/lib/invoices/tax-rate-default";
import type { InvoiceLineItem, InvoiceLineItemInput, InvoiceLineItemType } from "@/lib/invoices/types";
import type { Package } from "@/lib/packages/types";

const EMPTY_INPUT: InvoiceLineItemInput = {
  type: "item", description: "", quantity: "1", unitPrice: "", packageId: "",
  discountType: "fixed", discountValue: "", taxRatePercent: "",
};

function LineItemRow({
  item, onRemove, removing, editable, onSave,
}: {
  item: InvoiceLineItem;
  onRemove: () => void;
  removing: boolean;
  editable: boolean;
  /** Resolves true once saved. */
  onSave?: (input: { description: string; quantity: string; unitPrice: string }) => Promise<boolean>;
}) {
  const router = useRouter();
  const [saving, startSave] = React.useTransition();
  // Booking Financial Architecture Phase 3a: a line traced back to an Event
  // Order is a live projection, not something this editor owns — it isn't
  // even a real invoice_line_items row yet. Never removable from here;
  // that decision belongs to Event Order.
  const isProjected = !!item.eventOrderLineId;
  const meta =
    item.type === "discount" && item.discountType === "percent" && item.discountValue != null
      ? `${item.discountValue}% (frozen)`
      : item.type === "tax" && item.taxRateMode === "percent" && item.taxRateValue != null
        ? `${item.taxRateValue}% applied`
        : null;
  const [editing, setEditing] = React.useState(false);
  const [description, setDescription] = React.useState(item.description);
  const [quantity, setQuantity] = React.useState(String(item.quantity));
  const [unitPrice, setUnitPrice] = React.useState(String(item.unitPrice));

  function handleSave() {
    if (!onSave) return;
    startSave(async () => {
      if (!(await onSave({ description, quantity, unitPrice }))) return;
      startSave(() => {
        setEditing(false);
        router.refresh();
      });
    });
  }

  if (editing && editable && onSave) {
    return (
      <div className="grid gap-2 py-2 border-b border-border last:border-0 text-sm">
        <Input value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" />
        <div className="flex gap-2">
          <Input value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-label="Quantity" />
          <Input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} aria-label="Unit price" />
          <Button type="button" size="sm" disabled={saving} onClick={handleSave}>
            {saving ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Saving…</> : "Save"}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(false)}>Cancel</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="group grid grid-cols-[1fr_auto_auto_auto_auto] gap-2 items-center py-2 border-b border-border last:border-0 text-sm">
      <span className="text-foreground">
        {item.description}
        {meta && <span className="text-[10px] text-muted-foreground">{" · "}{meta}</span>}
        {isProjected && <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground align-middle">Event Order</span>}
      </span>
      <span className="text-muted-foreground text-right w-12">{item.quantity}×</span>
      <span className="text-muted-foreground text-right w-20">{item.type === "discount" || item.type === "deposit" ? `−${formatCurrency(item.unitPrice)}` : formatCurrency(item.unitPrice)}</span>
      <span className="font-medium text-right w-20">{item.type === "discount" || item.type === "deposit" ? `−${formatCurrency(item.amount)}` : formatCurrency(item.amount)}</span>
      {!editable ? (
        <span className="w-7" />
      ) : (
        <span className="flex w-14 justify-end gap-1">
          {onSave && (
            <button type="button" onClick={() => setEditing(true)}
              className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Edit line">
              Edit
            </button>
          )}
          {!isProjected && (
            <button type="button" onClick={onRemove} disabled={removing}
              className="rounded p-1 text-muted-foreground hover:text-destructive hover:bg-destructive/10" aria-label="Remove">
              {removing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            </button>
          )}
        </span>
      )}
    </div>
  );
}

export function InvoiceLineItemsEditor({
  invoiceId,
  initialItems,
  packages,
  invoiceStatus,
  lineTypes = LINE_ITEM_TYPES,
  defaultTaxPercent = null,
  revisionMode = false,
}: {
  invoiceId: string;
  initialItems: InvoiceLineItem[];
  packages: Package[];
  invoiceStatus: string;
  lineTypes?: { value: InvoiceLineItemType; label: string }[];
  /** Venue Invoice Adjustments default tax rate — prefills new Tax lines only. */
  defaultTaxPercent?: number | null;
  /** Issued-invoice revision. Saving does not email the client. */
  revisionMode?: boolean;
}) {
  // See lib/hooks/use-synced-state.ts — the invoice-status control on this
  // same page calls router.refresh() on status change, and Event-Order-
  // projected lines can also change from outside this component entirely.
  const router = useRouter();
  const [items, setItems] = useSyncedState(initialItems);
  const [showAdd, setShowAdd] = React.useState(false);
  const [input, setInput] = React.useState<InvoiceLineItemInput>(EMPTY_INPUT);
  const [addPending, startAdd] = React.useTransition();
  const [, startRefresh] = React.useTransition();
  const [removingId, setRemovingId] = React.useState<string | null>(null);
  const isEditable = invoiceStatus === "draft" || revisionMode;

  function handlePackagePick(pkg: Package) {
    setInput({
      type: "package",
      description: pkg.name,
      quantity: "1",
      unitPrice: pkg.basePrice == null ? "" : String(pkg.basePrice),
      packageId: pkg.id,
    });
  }

  function handleAdd() {
    startAdd(async () => {
      const result = revisionMode
        ? await reviseIssuedInvoiceAddLineAction(invoiceId, input)
        : await addLineItemAction(invoiceId, input);
      if (result.ok) {
        // The form stays on "Adding…" until the page has the new totals.
        startAdd(() => {
          setItems((p) => [...p, result.item]);
          setInput(EMPTY_INPUT);
          setShowAdd(false);
          router.refresh();
        });
      } else toast.error(result.message ?? "Could not add line item.");
    });
  }

  async function handleRemove(itemId: string) {
    setRemovingId(itemId);
    const result = revisionMode
      ? await reviseIssuedInvoiceRemoveLineAction(invoiceId, itemId)
      : await removeLineItemAction(invoiceId, itemId);
    if (result.ok) {
      startRefresh(() => {
        setItems((p) => p.filter((i) => i.id !== itemId));
        setRemovingId(null);
        router.refresh();
      });
    } else {
      setRemovingId(null);
      toast.error(result.message ?? "Could not remove.");
    }
  }

  const total = items.reduce((s, i) => {
    if (i.type === "deposit") return s; // payment allocation — not an invoice adjustment
    if (i.type === "discount") return s - i.amount;
    return s + i.amount;
  }, 0);

  return (
    <div className="space-y-4">
      {/* Package picker shortcuts */}
      {isEditable && packages.length > 0 && !showAdd && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Add from catalog</p>
          <div className="flex flex-wrap gap-2">
            {packages.filter((p) => p.isActive).map((pkg) => (
              <button key={pkg.id} type="button"
                onClick={() => { handlePackagePick(pkg); setShowAdd(true); }}
                className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:border-primary/40 hover:bg-muted/40 transition-colors">
                {pkg.name} — {pkg.basePrice == null ? "Set your price" : formatCurrency(pkg.basePrice)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Line items list */}
      {items.length > 0 && (
        <div>
          <div className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide pb-1 border-b border-border">
            <span>Description</span>
            <span className="w-12 text-right">Qty</span>
            <span className="w-20 text-right">Unit Price</span>
            <span className="w-20 text-right">Amount</span>
            <span className="w-7" />
          </div>
          {items.map((item) => (
            <LineItemRow key={item.id} item={item}
              onRemove={() => handleRemove(item.id)}
              removing={removingId === item.id}
              editable={isEditable}
              onSave={revisionMode ? async (next) => {
                const result = await reviseIssuedInvoiceUpdateLineAction(invoiceId, item.id, next);
                if (!result.ok) toast.error(result.message ?? "Could not update line item.");
                return result.ok;
              } : undefined} />
          ))}
        </div>
      )}

      {items.length === 0 && !showAdd && (
        <p className="text-sm text-muted-foreground py-4 text-center">No line items yet. Add packages or custom items below.</p>
      )}

      {/* Add form */}
      {isEditable && showAdd && (
        <div className="rounded-lg border border-ring bg-card p-4 space-y-3">
          {/* Discount type toggle — only for discount/deposit items */}
          {(() => {
            const isDiscount = input.type === "discount";
            const isTax = input.type === "tax";
            return (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Type</label>
                  <Select
                    value={input.type}
                    onValueChange={(v) => {
                      const nextType = v as InvoiceLineItemType;
                      setInput((p) => ({
                        ...p,
                        type: nextType,
                        discountType: "fixed",
                        discountValue: "",
                        taxRatePercent:
                          nextType === "tax" ? defaultTaxRateInput(defaultTaxPercent) : "",
                        unitPrice: "",
                      }));
                    }}
                    items={lineTypes}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{lineTypes.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Description *</label>
                  <Input value={input.description} onChange={(e) => setInput((p) => ({ ...p, description: e.target.value }))} placeholder="Item description…" autoFocus />
                </div>
                {!isDiscount && !isTax && (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Quantity</label>
                      <Input type="number" value={input.quantity} onChange={(e) => setInput((p) => ({ ...p, quantity: e.target.value }))} min="0" step="0.01" className="w-24" />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Unit price</label>
                      <Input value={input.unitPrice} onChange={(e) => setInput((p) => ({ ...p, unitPrice: e.target.value }))} placeholder="8,500" />
                    </div>
                  </>
                )}
                {isTax && (
                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="text-xs font-medium text-muted-foreground">Tax rate (%)</label>
                    <Input
                      value={input.taxRatePercent ?? ""}
                      onChange={(e) => setInput((p) => ({ ...p, taxRatePercent: e.target.value, unitPrice: "" }))}
                      placeholder={defaultTaxPercent != null ? String(defaultTaxPercent) : "e.g. 6.25"}
                      inputMode="decimal"
                      data-testid="invoice-tax-rate-input"
                    />
                    <p className="text-xs text-muted-foreground">
                      Starts from your venue default tax rate when set. Exclusive tax on (charges − discounts). The calculated amount is saved with this rate so later setting changes do not rewrite it.
                    </p>
                  </div>
                )}
                {isDiscount && (
                  <>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Discount type</label>
                      <div className="flex gap-1">
                        {([["fixed","$ Amount"],["percent","% of Subtotal"]] as const).map(([val, label]) => (
                          <button key={val} type="button" onClick={() => setInput((p) => ({ ...p, discountType: val, unitPrice: "", discountValue: "" }))}
                            className={`flex-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${input.discountType === val ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground hover:border-primary/40"}`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">
                        {input.discountType === "percent" ? "Percentage (%)" : "Amount ($)"}
                      </label>
                      <Input
                        value={input.discountType === "percent" ? (input.discountValue ?? "") : input.unitPrice}
                        onChange={(e) => input.discountType === "percent"
                          ? setInput((p) => ({ ...p, discountValue: e.target.value }))
                          : setInput((p) => ({ ...p, unitPrice: e.target.value }))}
                        placeholder={input.discountType === "percent" ? "10" : "1,000"}
                      />
                      {input.discountType === "percent" && (
                        <p className="text-xs text-muted-foreground">Dollar amount is frozen when you add this line — later edits to other lines do not recalculate it.</p>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => { setShowAdd(false); setInput(EMPTY_INPUT); }} disabled={addPending}>Cancel</Button>
            <Button
              type="button"
              size="sm"
              disabled={
                !input.description.trim()
                || addPending
                || (input.type === "tax" && !input.taxRatePercent)
                || (input.type === "discount" && input.discountType === "percent" && !input.discountValue)
                || (input.type === "discount" && input.discountType === "fixed" && !input.unitPrice)
                || (input.type !== "discount" && input.type !== "tax" && !input.unitPrice)
              }
              onClick={handleAdd}
            >
              {addPending ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Adding…</> : "Add Line Item"}
            </Button>
          </div>
        </div>
      )}

      {isEditable && !showAdd && (
        <div className="space-y-2" data-testid="invoice-adjustments">
          {(lineTypes.some((t) => t.value === "discount") || lineTypes.some((t) => t.value === "tax")) && (
            <div className="rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Invoice adjustments
              </p>
              <p className="text-xs text-muted-foreground">
                {revisionMode
                  ? "Add a discount or exclusive tax line. Rates and amounts are saved on the line so later Settings changes do not rewrite them. Saving does not email the client."
                  : "Add a discount or exclusive tax line on this draft invoice. Rates and amounts are saved on the line so later Settings changes do not rewrite them."}
              </p>
              <div className="flex flex-wrap gap-2">
                {lineTypes.some((t) => t.value === "discount") ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    data-testid="invoice-add-discount"
                    onClick={() => {
                      setInput({ ...EMPTY_INPUT, type: "discount", description: "Discount", discountType: "fixed" });
                      setShowAdd(true);
                    }}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add discount
                  </Button>
                ) : null}
                {lineTypes.some((t) => t.value === "tax") ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8"
                    data-testid="invoice-add-tax"
                    onClick={() => {
                      setInput({
                        ...EMPTY_INPUT,
                        type: "tax",
                        description: "Tax",
                        taxRatePercent: defaultTaxRateInput(defaultTaxPercent),
                      });
                      setShowAdd(true);
                    }}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" /> Add tax
                  </Button>
                ) : null}
              </div>
            </div>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => setShowAdd(true)} data-testid="invoice-add-line-item">
            <Plus className="mr-1 h-3.5 w-3.5" /> Add Line Item
          </Button>
        </div>
      )}

      {/* Totals */}
      {items.length > 0 && (
        <div className="flex justify-end">
          <div className="space-y-1 text-sm min-w-48">
            <div className="flex justify-between font-semibold text-heading pt-2 border-t border-border">
              <span>Total</span>
              <span>{formatCurrency(total)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
