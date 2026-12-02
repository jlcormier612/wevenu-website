"use client";

import * as React from "react";

import { toast } from "sonner";

import { updateStockSharingAction } from "@/app/(app)/library/inventory/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { StockSharingMode, StockSharingSettings } from "@/lib/inventory/reservations";

/** Venue setting: whether events on the same day can reuse the same stock. */
export function StockSharingSetting({ initial }: { initial: StockSharingSettings }) {
  const [mode, setMode] = React.useState<StockSharingMode>(initial.mode);
  const [hours, setHours] = React.useState(String(initial.turnaroundMinutes / 60));
  const [saved, setSaved] = React.useState(initial);
  const [expanded, setExpanded] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const minutes = Math.round(Number(hours) * 60);
  const dirty = mode !== saved.mode || (mode === "by_time" && minutes !== saved.turnaroundMinutes);

  const summary =
    saved.mode === "by_time"
      ? "Events can share inventory when their times don't overlap."
      : "Each event on the same day needs its own inventory.";

  function save() {
    startTransition(async () => {
      const result = await updateStockSharingAction(
        mode,
        mode === "by_time" ? minutes : saved.turnaroundMinutes,
      );
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setSaved({ mode, turnaroundMinutes: mode === "by_time" ? minutes : saved.turnaroundMinutes });
      toast.success("Stock sharing saved.");
      setExpanded(false);
    });
  }

  return (
    <div
      className="rounded-xl border border-border bg-card"
      data-testid="stock-sharing-setting"
      data-expanded={expanded ? "true" : "false"}
    >
      <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-heading">Inventory sharing between events</p>
          <p className="text-xs text-muted-foreground" data-testid="stock-sharing-summary">
            {summary}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setExpanded((v) => !v)}
          data-testid="stock-sharing-toggle"
        >
          {expanded ? "Hide settings" : "Change settings"}
        </Button>
      </div>

      {expanded ? (
        <div className="space-y-3 border-t border-border px-4 py-4">
          <p className="text-xs text-muted-foreground">
            HTC warns you about possible shortages. It does not block bookings or automatically change
            Event Orders. Times run from setup to teardown; events without times count as all day.
          </p>
          <RadioGroup value={mode} onValueChange={(v) => setMode(v as StockSharingMode)} className="gap-2">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3">
              <RadioGroupItem value="same_day" className="mt-0.5" data-testid="stock-sharing-same-day" />
              <span>
                <span className="block text-sm font-medium text-heading">Never on the same day</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Every event on a date needs its own stock.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-3">
              <RadioGroupItem value="by_time" className="mt-0.5" data-testid="stock-sharing-by-time" />
              <span className="space-y-2">
                <span className="block text-sm font-medium text-heading">When their times don&apos;t overlap</span>
                <span className="block text-xs text-muted-foreground">
                  A morning shower and an evening wedding can reuse the same chairs if there&apos;s enough
                  time between them.
                </span>
                {mode === "by_time" ? (
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    Turnaround needed between events
                    <Input
                      type="number"
                      min={0}
                      max={24}
                      step={0.5}
                      value={hours}
                      onChange={(e) => setHours(e.target.value)}
                      className="h-8 w-20 text-sm"
                      data-testid="stock-sharing-turnaround-hours"
                    />
                    hours
                  </span>
                ) : null}
              </span>
            </label>
          </RadioGroup>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={!dirty || pending}
              onClick={save}
              data-testid="stock-sharing-save"
            >
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
