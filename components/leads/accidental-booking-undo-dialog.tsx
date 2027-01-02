"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LEAD_STATUSES } from "@/lib/leads/constants";
import { isManuallyAssignableSalesStage, isSalesStage } from "@/lib/leads/sales-stages";

const RETURN_STAGES = LEAD_STATUSES.filter(
  (stage) => isSalesStage(stage.value) && isManuallyAssignableSalesStage(stage.value) && stage.value !== "lost",
);

export function AccidentalBookingUndoDialog({
  open,
  confirming = false,
  loading = false,
  needsReturnStage = false,
  returnSalesStageLabel = null,
  loadError = null,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  confirming?: boolean;
  loading?: boolean;
  needsReturnStage?: boolean;
  returnSalesStageLabel?: string | null;
  loadError?: string | null;
  onCancel: () => void;
  onConfirm: (returnSalesStage?: string) => void;
}) {
  const [returnStage, setReturnStage] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !confirming) onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirming, onCancel]);

  if (!open) return null;

  const blocked = loading || !!loadError || (needsReturnStage && !returnStage);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
      <button
        type="button"
        aria-label="Cancel"
        className="absolute inset-0 bg-black/40"
        onClick={() => {
          setReturnStage("");
          onCancel();
        }}
        disabled={confirming}
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="accidental-booking-undo-title"
        aria-describedby="accidental-booking-undo-desc"
        data-testid="accidental-booking-undo-dialog"
        className="relative z-10 w-full max-w-md rounded-lg border border-border bg-card p-5 shadow-lg"
      >
        <h2 id="accidental-booking-undo-title" className="text-base font-semibold text-heading">
          Undo this accidental booking?
        </h2>
        <p
          id="accidental-booking-undo-desc"
          className="mt-2 whitespace-pre-line text-sm text-muted-foreground leading-relaxed"
        >
          Use this only when this couple was marked Booked by mistake and is still a live lead.
          They will return to the sales pipeline. This booking will no longer reserve the date.
          If they already had a hold that has not expired, that hold will protect the date again.
          The workspace, documents, contract, payments, and history will stay. This does not send a
          cancellation message. If the booking actually fell through, cancel the event instead.
        </p>
        {loadError ? <p className="mt-3 text-sm text-destructive">{loadError}</p> : null}
        {!loadError && !needsReturnStage && returnSalesStageLabel ? (
          <p className="mt-3 text-sm text-foreground">
            They will return to {returnSalesStageLabel}.
          </p>
        ) : null}
        {!loadError && needsReturnStage ? (
          <div className="mt-3 space-y-1.5">
            <label htmlFor="accidental-booking-return-stage" className="text-sm font-medium text-heading">
              Return to sales stage
            </label>
            <Select value={returnStage} onValueChange={setReturnStage}>
              <SelectTrigger id="accidental-booking-return-stage" data-testid="accidental-booking-return-stage">
                <SelectValue placeholder="Choose the stage they were in" />
              </SelectTrigger>
              <SelectContent>
                {RETURN_STAGES.map((stage) => (
                  <SelectItem key={stage.value} value={stage.value}>{stage.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={confirming}
            onClick={() => {
              setReturnStage("");
              onCancel();
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="default"
            data-testid="accidental-booking-undo-confirm"
            disabled={confirming || blocked}
            onClick={() => {
              const chosen = needsReturnStage ? returnStage : undefined;
              setReturnStage("");
              onConfirm(chosen);
            }}
          >
            {confirming ? "Undoing…" : "Undo accidental booking"}
          </Button>
        </div>
      </div>
    </div>
  );
}
