"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { saveCommercialBookingPrefsAction } from "@/app/(app)/settings/commercial-booking-actions";
import { CustomPaymentScheduleBuilder } from "@/components/settings/custom-payment-schedule-builder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { VenueCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";
import {
  formatDefaultTaxPercentInput,
  isDefaultTaxPercentDraft,
  normalizeDefaultTaxPercent,
} from "@/lib/booking-journey/venue-prefs";
import { SCHEDULE_PRESETS } from "@/lib/payments/constants";
import {
  defaultCustomScheduleTemplate,
  validateCustomScheduleTemplate,
} from "@/lib/payments/custom-default-schedule";

function RadioOption({
  name,
  checked,
  onChange,
  title,
  description,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  title: string;
  description: string;
}) {
  return (
    <label className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 cursor-pointer">
      <input
        type="radio"
        name={name}
        className="mt-1"
        checked={checked}
        onChange={onChange}
      />
      <span>
        <span className="block text-sm font-medium text-heading">{title}</span>
        <span className="block text-xs text-muted-foreground">{description}</span>
      </span>
    </label>
  );
}

export function CommercialBookingPrefsSection({
  initial,
}: {
  initial: VenueCommercialBookingPrefs;
}) {
  const router = useRouter();
  const [prefs, setPrefs] = React.useState(initial);
  const [taxPercentText, setTaxPercentText] = React.useState(
    formatDefaultTaxPercentInput(initial.defaultTaxPercent),
  );
  const [pending, startTransition] = React.useTransition();

  function save() {
    if (prefs.remainingBalanceMode === "plan" && prefs.defaultSchedulePresetId === "custom") {
      const v = validateCustomScheduleTemplate(prefs.defaultCustomSchedule);
      if (!v.ok) {
        toast.error(v.errors[0] ?? "Fix your Custom payment schedule before saving.");
        return;
      }
    }
    const taxPercent = prefs.useTaxes
      ? normalizeDefaultTaxPercent(taxPercentText.trim() ? taxPercentText : null)
      : null;
    if (prefs.useTaxes && taxPercentText.trim() && taxPercent == null) {
      toast.error("Enter a tax rate between 0 and 100 with up to two decimal places.");
      return;
    }
    startTransition(async () => {
      const result = await saveCommercialBookingPrefsAction({
        ...prefs,
        defaultTaxPercent: taxPercent,
        // Always persist inert processOrder; never deposit_first.
        processOrder: "agreement_first",
        initialPaymentRequired: prefs.collectInitialPayment,
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setPrefs(result.prefs);
      setTaxPercentText(formatDefaultTaxPercentInput(result.prefs.defaultTaxPercent));
      toast.success("Booking preferences saved.");
      router.refresh();
    });
  }

  const remainingMode = prefs.remainingBalanceMode === "plan" ? "plan" : "final";
  const planSelectValue = prefs.defaultSchedulePresetId ?? "deposit_remaining";

  return (
    <div className="space-y-8">
      <p className="text-sm text-muted-foreground">
        These defaults guide how you sell and collect payment. They do not decide when a
        relationship becomes Booked — you do that when you&apos;re ready.
      </p>

      <section className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          How you sell
        </p>
        <div className="space-y-2">
          <Label className="text-sm font-medium text-heading">Agreement</Label>
          <div className="space-y-2">
            <RadioOption
              name="agreement"
              checked={prefs.agreementMethod === "offer"}
              onChange={() => setPrefs((p) => ({ ...p, agreementMethod: "offer" }))}
              title="Proposal"
              description="Let the couple choose"
            />
            <RadioOption
              name="agreement"
              checked={prefs.agreementMethod === "contract"}
              onChange={() => setPrefs((p) => ({ ...p, agreementMethod: "contract" }))}
              title="Contract"
              description="We already know what they're buying"
            />
            <RadioOption
              name="agreement"
              checked={prefs.agreementMethod === "either"}
              onChange={() => setPrefs((p) => ({ ...p, agreementMethod: "either" }))}
              title="Either"
              description="Choose per booking"
            />
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Initial payment
        </p>
        <div className="space-y-2">
          <Label className="text-sm font-medium text-heading">Collect an initial payment?</Label>
          <div className="space-y-2">
            <RadioOption
              name="collect-initial"
              checked={prefs.collectInitialPayment}
              onChange={() =>
                setPrefs((p) => ({
                  ...p,
                  collectInitialPayment: true,
                  initialPaymentRequired: true,
                }))
              }
              title="Yes"
              description="Use a default % or fixed dollar amount when booking"
            />
            <RadioOption
              name="collect-initial"
              checked={!prefs.collectInitialPayment}
              onChange={() =>
                setPrefs((p) => ({
                  ...p,
                  collectInitialPayment: false,
                  initialPaymentRequired: false,
                }))
              }
              title="No"
              description="No initial payment by default — you can still add one on a booking"
            />
          </div>
        </div>
        {prefs.collectInitialPayment ? (
          <div className="space-y-3 max-w-lg">
            <div className="space-y-2">
              <Label className="text-sm font-medium text-heading">Amount type</Label>
              <div className="space-y-2">
                <RadioOption
                  name="initial-payment-mode"
                  checked={prefs.initialPaymentMode !== "fixed"}
                  onChange={() =>
                    setPrefs((p) => ({ ...p, initialPaymentMode: "percent" }))
                  }
                  title="Percentage of package total"
                  description="Classic deposit — e.g. 25% of the selected package"
                />
                <RadioOption
                  name="initial-payment-mode"
                  checked={prefs.initialPaymentMode === "fixed"}
                  onChange={() =>
                    setPrefs((p) => ({
                      ...p,
                      initialPaymentMode: "fixed",
                      defaultDepositAmount: p.defaultDepositAmount ?? 1000,
                    }))
                  }
                  title="Fixed dollar amount"
                  description="Same dollar amount regardless of package total — e.g. $1,000"
                />
              </div>
            </div>
            {prefs.initialPaymentMode === "fixed" ? (
              <div className="space-y-2 max-w-xs">
                <Label htmlFor="default-deposit-amount">Default initial payment</Label>
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">$</span>
                  <Input
                    id="default-deposit-amount"
                    type="number"
                    min={0}
                    step={1}
                    value={prefs.defaultDepositAmount ?? ""}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        defaultDepositAmount: e.target.value === ""
                          ? null
                          : Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2 max-w-xs">
                <Label htmlFor="default-deposit-pct">Default initial payment</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="default-deposit-pct"
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={prefs.defaultDepositPercent}
                    onChange={(e) =>
                      setPrefs((p) => ({
                        ...p,
                        defaultDepositPercent: Number(e.target.value) || 0,
                      }))
                    }
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label className="text-sm font-medium text-heading">What is this payment?</Label>
              <div className="space-y-2">
                <RadioOption
                  name="initial-applies-balance"
                  checked={prefs.initialPaymentAppliesToBalance !== false}
                  onChange={() =>
                    setPrefs((p) => ({ ...p, initialPaymentAppliesToBalance: true }))
                  }
                  title="Deposit toward the rental / package"
                  description="Paid amount reduces the balance owed on the venue rental"
                />
                <RadioOption
                  name="initial-applies-balance"
                  checked={prefs.initialPaymentAppliesToBalance === false}
                  onChange={() =>
                    setPrefs((p) => ({ ...p, initialPaymentAppliesToBalance: false }))
                  }
                  title="Booking retainer (does not apply to rental balance)"
                  description="Holds the date / commitment fee — rental payment plan stays based on contracted total"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="initial-payment-copy">
                Retainer / deposit language (optional)
              </Label>
              <textarea
                id="initial-payment-copy"
                className="flex min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={prefs.initialPaymentCopy ?? ""}
                onChange={(e) =>
                  setPrefs((p) => ({
                    ...p,
                    initialPaymentCopy: e.target.value.trim() ? e.target.value : null,
                  }))
                }
                placeholder="e.g. Refundable damage deposit language, forfeit rules…"
              />
              <p className="text-xs text-muted-foreground">
                Shown with payment instructions. Does not change ledger math.
              </p>
            </div>
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Payment collection
        </p>
        <div className="space-y-2">
          <Label className="text-sm font-medium text-heading">How do you collect payments?</Label>
          <div className="space-y-2">
            <RadioOption
              name="payment-collection"
              checked={prefs.paymentCollection === "online"}
              onChange={() => setPrefs((p) => ({ ...p, paymentCollection: "online" }))}
              title="Online through HTC"
              description="Request payment links through Hello to Cheers"
            />
            <RadioOption
              name="payment-collection"
              checked={prefs.paymentCollection === "external"}
              onChange={() => setPrefs((p) => ({ ...p, paymentCollection: "external" }))}
              title="Outside HTC"
              description="Record payments you collect elsewhere"
            />
            <RadioOption
              name="payment-collection"
              checked={prefs.paymentCollection === "either"}
              onChange={() => setPrefs((p) => ({ ...p, paymentCollection: "either" }))}
              title="Either"
              description="Choose online or outside per booking"
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label className="text-sm font-medium text-heading">
            Accepted payment methods
          </Label>
          <p className="text-xs text-muted-foreground">
            Venue Payment Collection Preferences are the source of truth for how clients are instructed to pay — including venues that do not accept online payments.
          </p>
          <div className="space-y-2">
            {(
              [
                ["online", "Online payment"],
                ["check", "Check"],
                ["cash", "Cash"],
                ["ach", "ACH / bank transfer"],
                ["other", "Other / manual"],
              ] as const
            ).map(([value, label]) => {
              const checked = prefs.acceptedPaymentMethods.includes(value);
              return (
                <label key={value} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={checked}
                    onChange={(e) =>
                      setPrefs((p) => {
                        const next = e.target.checked
                          ? [...new Set([...p.acceptedPaymentMethods, value])]
                          : p.acceptedPaymentMethods.filter((m) => m !== value);
                        return {
                          ...p,
                          acceptedPaymentMethods:
                            next.length > 0 ? next : p.acceptedPaymentMethods,
                        };
                      })
                    }
                  />
                  <span className="font-medium text-heading">{label}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="client-payment-instructions" className="text-sm font-medium text-heading">
            Client-facing payment instructions
          </Label>
          <p className="text-xs text-muted-foreground">
            Shown when clients view an invoice or payment obligation. Do not rewrite these on every invoice.
          </p>
          <textarea
            id="client-payment-instructions"
            className="min-h-[96px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={prefs.clientPaymentInstructions ?? ""}
            onChange={(e) =>
              setPrefs((p) => ({
                ...p,
                clientPaymentInstructions: e.target.value.trim() ? e.target.value : null,
              }))
            }
            placeholder="Example: Mail checks to … or send ACH to …"
          />
        </div>
      </section>

      <section className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Invoice adjustments
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={prefs.useTaxes}
            onChange={(e) => {
              const checked = e.target.checked;
              setPrefs((p) => ({
                ...p,
                useTaxes: checked,
                defaultTaxPercent: checked ? p.defaultTaxPercent : null,
              }));
              if (!checked) setTaxPercentText("");
            }}
          />
          <span>
            <span className="font-medium text-heading">Use taxes</span>
            <span className="block text-muted-foreground">
              Allow tax on Selected Package terms and invoices. Enabling this does not add tax automatically — you apply it when you choose. Tax is calculated as an exclusive percentage of the discounted package amount. You are responsible for choosing a rate that fits your situation; Hello to Cheers does not determine legal tax obligations.
            </span>
          </span>
        </label>
        {prefs.useTaxes && (
          <div className="ml-6 space-y-1.5">
            <Label htmlFor="default-tax-percent" className="text-sm font-medium text-heading">
              Default tax rate (%)
            </Label>
            <Input
              id="default-tax-percent"
              inputMode="decimal"
              className="max-w-[8rem]"
              value={taxPercentText}
              onChange={(e) => {
                const raw = e.target.value;
                if (!isDefaultTaxPercentDraft(raw)) return;
                setTaxPercentText(raw);
                if (!raw.trim()) {
                  setPrefs((p) => ({ ...p, defaultTaxPercent: null }));
                  return;
                }
                if (raw.endsWith(".")) {
                  const partial = normalizeDefaultTaxPercent(raw.slice(0, -1));
                  if (partial != null) {
                    setPrefs((p) => ({ ...p, defaultTaxPercent: partial }));
                  }
                  return;
                }
                const parsed = normalizeDefaultTaxPercent(raw);
                if (parsed == null) return;
                setPrefs((p) => ({ ...p, defaultTaxPercent: parsed }));
              }}
              placeholder="6.25"
            />
            <p className="text-xs text-muted-foreground">
              Suggested when you apply tax. Already-applied rates on a Selected Package or invoice stay as saved.
            </p>
          </div>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={prefs.useDiscounts}
            onChange={(e) => setPrefs((p) => ({ ...p, useDiscounts: e.target.checked }))}
          />
          <span>
            <span className="font-medium text-heading">Use discounts</span>
            <span className="block text-muted-foreground">
              Allow discounts on Selected Package terms and invoices. Percentage discounts freeze their dollar amount when applied.
            </span>
          </span>
        </label>
      </section>

      <section className="space-y-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Remaining balance
        </p>
        <div className="space-y-2">
          <Label className="text-sm font-medium text-heading">
            How do you normally collect the remaining balance?
          </Label>
          <div className="space-y-2">
            <RadioOption
              name="remaining-balance"
              checked={remainingMode === "final"}
              onChange={() =>
                setPrefs((p) => ({
                  ...p,
                  remainingBalanceMode: "final",
                  defaultSchedulePresetId: null,
                  defaultCustomSchedule: null,
                }))
              }
              title="One final payment"
              description="Deposit (if any) plus one remaining balance"
            />
            <RadioOption
              name="remaining-balance"
              checked={remainingMode === "plan"}
              onChange={() => setPrefs((p) => ({ ...p, remainingBalanceMode: "plan" }))}
              title="Payment plan"
              description="Use a default installment schedule"
            />
          </div>
        </div>
        {remainingMode === "plan" ? (
          <div className="space-y-3">
            <div className="space-y-2 max-w-sm">
              <Label>Default payment plan</Label>
              <Select
                value={planSelectValue}
                onValueChange={(v) =>
                  setPrefs((p) => {
                    if (v === "deposit_remaining") {
                      return {
                        ...p,
                        defaultSchedulePresetId: null,
                        defaultCustomSchedule: null,
                      };
                    }
                    if (v === "custom") {
                      return {
                        ...p,
                        defaultSchedulePresetId: "custom",
                        defaultCustomSchedule:
                          p.defaultCustomSchedule ?? defaultCustomScheduleTemplate("percentage"),
                      };
                    }
                    return {
                      ...p,
                      defaultSchedulePresetId: v,
                      defaultCustomSchedule: null,
                    };
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="deposit_remaining">Deposit + final balance</SelectItem>
                  {SCHEDULE_PRESETS.filter((p) => p.items.length > 0).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
                  <SelectItem value="custom">Custom</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Choose a preset, or Custom to create your own schedule.
              </p>
            </div>
            {planSelectValue === "custom" ? (
              <CustomPaymentScheduleBuilder
                value={prefs.defaultCustomSchedule}
                onChange={(defaultCustomSchedule) =>
                  setPrefs((p) => ({
                    ...p,
                    defaultSchedulePresetId: "custom",
                    defaultCustomSchedule,
                  }))
                }
              />
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="flex justify-end">
        <Button type="button" onClick={save} disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              Saving…
            </>
          ) : (
            "Save booking preferences"
          )}
        </Button>
      </div>
    </div>
  );
}
