"use client";

/**
 * Explicit history-sharing when adding a participant to a selected conversation.
 * Default: Start fresh (founder-approved). Share full history requires deliberate choice.
 */
import * as React from "react";
import type { HistoryAccessPolicy } from "@/lib/conversations/audience";
import { DEFAULT_HISTORY_ACCESS_ON_ADD } from "@/lib/conversations/audience";

export function HistoryShareDialog({
  participantLabel,
  open,
  onCancel,
  onConfirm,
  busy = false,
}: {
  participantLabel: string;
  open: boolean;
  onCancel: () => void;
  onConfirm: (policy: HistoryAccessPolicy) => void;
  busy?: boolean;
}) {
  const [policy, setPolicy] = React.useState<HistoryAccessPolicy>(DEFAULT_HISTORY_ACCESS_ON_ADD);

  React.useEffect(() => {
    if (open) setPolicy(DEFAULT_HISTORY_ACCESS_ON_ADD);
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-sm border border-border bg-card p-4 shadow-lg">
        <h2 className="text-base font-semibold">Share conversation history?</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          When adding {participantLabel}, earlier private messages stay hidden unless you
          explicitly share this thread&apos;s history.
        </p>
        <div className="mt-4 space-y-2">
          <label className="flex cursor-pointer gap-2 rounded-sm border border-border p-3 text-sm">
            <input
              type="radio"
              name="history"
              checked={policy === "start_fresh"}
              onChange={() => setPolicy("start_fresh")}
            />
            <span>
              <span className="font-medium">Start fresh</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                They see only new messages going forward. (Recommended)
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer gap-2 rounded-sm border border-border p-3 text-sm">
            <input
              type="radio"
              name="history"
              checked={policy === "shared_history"}
              onChange={() => setPolicy("shared_history")}
            />
            <span>
              <span className="font-medium">Share full history</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                They can read prior messages in this conversation only.
              </span>
            </span>
          </label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="rounded-sm border border-border px-3 py-1.5 text-sm"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="rounded-sm bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-50"
            onClick={() => onConfirm(policy)}
            disabled={busy}
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
