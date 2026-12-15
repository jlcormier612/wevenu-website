"use client";

/**
 * FinalizeGuestCountCard — Guest List Commitment Submit, then lock.
 * First submit becomes the venue operational count. After lock, the couple
 * can only request a change for venue approve/deny (not silent resubmit).
 */

import * as React from "react";
import { CheckCircle2, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { celebrateLuv } from "@/lib/luv/celebrate";
import { coupleCelebrationMessage } from "@/lib/luv/celebrations";

type PendingChangeRequest = {
  id: string;
  count: number;
  reason: string | null;
  requestedAt: string;
};

type GuestCountStatus = {
  liveSuggestedCount: number;
  currentEventGuestCount: number | null;
  locked?: boolean;
  pendingChangeRequest?: PendingChangeRequest | null;
  lastSubmission: { count: number; note: string | null; submittedAt: string } | null;
};

export function FinalizeGuestCountCard({ token }: { token: string }) {
  const [status, setStatus] = React.useState<GuestCountStatus | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [requestMode, setRequestMode] = React.useState(false);
  const [count, setCount] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const load = React.useCallback(() => {
    fetch(`/api/portal/guest-count?token=${token}`)
      .then((r) => r.json())
      .then((d: GuestCountStatus) => {
        setStatus(d);
        setCount(String(d.lastSubmission?.count ?? d.liveSuggestedCount ?? 0));
      })
      .catch(() => {});
  }, [token]);

  React.useEffect(() => {
    load();
  }, [load]);

  async function submitFinal() {
    const n = parseInt(count, 10);
    if (Number.isNaN(n) || n < 0) {
      toast.error("Enter a valid guest count.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/portal/guest-count", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, count: n }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        celebrated?: boolean;
        error?: string;
        message?: string;
      };
      if (data.ok) {
        if (data.celebrated) {
          celebrateLuv(coupleCelebrationMessage("guest_list_submitted"));
        } else {
          toast.success("Your guest count is submitted — your venue has it now.");
        }
        setEditing(false);
        setConfirming(false);
        setRequestMode(false);
        load();
      } else if (data.error === "locked") {
        toast.error(data.message ?? "Your final guest count is locked. Request a change instead.");
        setEditing(false);
        setConfirming(false);
        load();
      } else {
        toast.error("Couldn't submit your guest count. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function submitChangeRequest() {
    const n = parseInt(count, 10);
    if (Number.isNaN(n) || n < 0) {
      toast.error("Enter a valid guest count.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/portal/guest-count", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
          count: n,
          reason: reason.trim() || null,
          action: "request_change",
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (data.ok) {
        toast.success("Change request sent — your venue will review it.");
        setEditing(false);
        setConfirming(false);
        setRequestMode(false);
        setReason("");
        load();
      } else {
        toast.error(data.message ?? "Couldn't send the change request.");
        if (data.error === "pending_exists") load();
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (!status) return null;

  const hasSubmission = !!status.lastSubmission;
  const locked = Boolean(status.locked ?? hasSubmission);
  const pending = status.pendingChangeRequest ?? null;

  return (
    <div
      id="portal-focus-guests-finalize"
      className="rounded-2xl border border-border bg-card p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-heading">Guest Count</p>
          {hasSubmission ? (
            <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" style={{ color: "var(--venue-primary)" }} />
              You submitted {status.lastSubmission!.count} guests on{" "}
              {new Date(status.lastSubmission!.submittedAt).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              })}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground mt-0.5">Not yet submitted to your venue.</p>
          )}
          {locked ? (
            <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5" />
              Final count is locked. Changes need venue review.
            </p>
          ) : null}
        </div>
        <p className="text-2xl font-semibold text-heading shrink-0">{status.liveSuggestedCount}</p>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {status.liveSuggestedCount} currently attending, based on your live RSVPs — this is only
        visible to you until you submit.
      </p>

      {pending ? (
        <div className="rounded-xl bg-muted/40 p-3 space-y-1">
          <p className="text-sm text-foreground">
            Change request pending: <strong>{pending.count}</strong> guests
          </p>
          {pending.reason ? (
            <p className="text-xs text-muted-foreground">Reason: {pending.reason}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Requested{" "}
            {new Date(pending.requestedAt).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
            })}
            . Only one change request can be open at a time. Message your venue if you need to
            discuss further while this is pending.
          </p>
        </div>
      ) : null}

      {!editing ? (
        !pending ? (
          <div className="space-y-2">
            {!locked ? (
              <p className="text-[11px] text-muted-foreground">
                Submitting locks this number for your venue. You won&apos;t be able to keep
                changing it here — only request a change for them to review.
              </p>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                You can have one open change request at a time. For anything beyond that, message
                your venue to discuss.
              </p>
            )}
            <Button
              type="button"
              variant={locked ? "outline" : "default"}
              size="sm"
              onClick={() => {
                setCount(String(status.liveSuggestedCount));
                setRequestMode(locked);
                setEditing(true);
                setConfirming(false);
              }}
            >
              {locked ? "Request a change" : "Finalize Guest Count"}
            </Button>
          </div>
        ) : null
      ) : !confirming ? (
        <div className="space-y-2">
          <label className="text-xs font-medium text-muted-foreground">
            {requestMode ? "Requested guest count" : "Final guest count"}
          </label>
          <input
            type="number"
            min={0}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
          />
          {requestMode ? (
            <>
              <label className="text-xs font-medium text-muted-foreground">
                Reason (optional)
              </label>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={2}
                placeholder="Why does the count need to change?"
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <p className="text-[11px] text-muted-foreground">
                Only one change request can be open at a time. If you need to talk it through or
                change again after they respond, message your venue.
              </p>
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              After you submit, this count is locked. You can&apos;t keep resubmitting from here —
              only send a change request for venue review.
            </p>
          )}
          <div className="flex gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setEditing(false);
                setRequestMode(false);
                setReason("");
              }}
            >
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={() => setConfirming(true)}>
              Continue
            </Button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl bg-muted/40 p-3 space-y-2.5">
          <p className="text-sm text-foreground">
            {requestMode ? (
              <>
                You&apos;re requesting <strong>{count}</strong> guests. Your venue must approve
                before anything changes. Only one request can be open at a time — message them if
                you need to discuss further.
              </>
            ) : (
              <>
                You&apos;re submitting <strong>{count}</strong> guests as your final count. This
                becomes visible to your venue and <strong>locks</strong> — you won&apos;t be able
                to keep submitting updates from here.
              </>
            )}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirming(false)}
              disabled={submitting}
            >
              Back
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={requestMode ? submitChangeRequest : submitFinal}
              disabled={submitting}
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : requestMode ? (
                "Send change request"
              ) : (
                "Submit Final Guest Count"
              )}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
