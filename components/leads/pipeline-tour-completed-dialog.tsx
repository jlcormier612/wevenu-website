"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

/**
 * Pre-commit prompt when a board drop onto Tour Completed finds a tour that
 * is still scheduled. Cancel is the safe default.
 */
export function PipelineTourCompletedDialog({
  open,
  title,
  body,
  leaveLabel,
  completeLabel,
  confirming = false,
  onCancel,
  onLeaveScheduled,
  onMarkCompleted,
}: {
  open: boolean;
  title: string;
  body: string;
  leaveLabel: string;
  completeLabel: string | null;
  confirming?: boolean;
  onCancel: () => void;
  onLeaveScheduled: () => void;
  onMarkCompleted: () => void;
}) {
  React.useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !confirming) onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, confirming, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
      <button
        type="button"
        aria-label="Cancel"
        className="absolute inset-0 bg-black/40"
        onClick={() => { if (!confirming) onCancel(); }}
      />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="pipeline-tour-completed-title"
        aria-describedby="pipeline-tour-completed-desc"
        data-testid="pipeline-tour-completed-dialog"
        className="relative z-10 w-full max-w-md rounded-lg border border-border bg-card p-5 shadow-lg"
      >
        <h2 id="pipeline-tour-completed-title" className="text-base font-semibold text-heading">
          {title}
        </h2>
        <p id="pipeline-tour-completed-desc" className="mt-2 text-sm text-muted-foreground leading-relaxed">
          {body}
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button type="button" variant="outline" autoFocus disabled={confirming} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="outline" disabled={confirming} onClick={onLeaveScheduled}>
            {leaveLabel}
          </Button>
          {completeLabel ? (
            <Button type="button" variant="default" disabled={confirming} onClick={onMarkCompleted}>
              {completeLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
