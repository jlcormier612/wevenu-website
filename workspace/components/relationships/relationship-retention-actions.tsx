"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createPortal } from "react-dom";

type Mode = "archive" | "restore" | "delete" | null;

type Props = {
  relationshipId: string;
  relationshipName: string;
  archived: boolean;
  canEdit: boolean;
};

export function RelationshipRetentionActions({
  relationshipId,
  relationshipName,
  archived,
  canEdit,
}: Props) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canEdit && !archived) return null;

  async function confirm() {
    if (!mode) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/relationships/retention", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: mode, relationshipId }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setError(data?.message || "That change could not be saved.");
        setPending(false);
        return;
      }
      setMode(null);
      if (mode === "delete") {
        router.push("/sales");
        router.refresh();
        return;
      }
      router.refresh();
    } catch {
      setError("That change could not be saved.");
    } finally {
      setPending(false);
    }
  }

  const title =
    mode === "delete"
      ? "Delete this relationship permanently?"
      : mode === "restore"
        ? "Restore this prospect?"
        : "Archive this prospect?";

  const body =
    mode === "delete" ? (
      <>
        <p>
          You&apos;re about to permanently delete {relationshipName} and its associated
          CRM-only records. This cannot be undone.
        </p>
        <p className="mt-2">
          If this is an invalid or incorrectly created prospect, deletion will remove it
          from the CRM and applicable reporting.
        </p>
      </>
    ) : mode === "restore" ? (
      <p>
        {relationshipName} will return to active Sales pipeline views and counts. Its
        notes, messages, tasks, and timeline stay as they are.
      </p>
    ) : (
      <p>
        Archiving removes {relationshipName} from active Sales pipeline views and active
        prospect counts. Notes, messages, tasks, and the timeline stay on this page. You
        can find it again under Archived on Sales, and you can restore it.
      </p>
    );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {archived ? (
        <p className="mr-1 text-sm text-[var(--htc-muted)]" data-testid="archived-banner">
          Archived. History is still on this page.
        </p>
      ) : null}
      {canEdit && archived ? (
        <button
          type="button"
          className="ws-btn"
          data-testid="relationship-restore"
          onClick={() => {
            setError(null);
            setMode("restore");
          }}
        >
          Restore
        </button>
      ) : null}
      {canEdit && !archived ? (
        <button
          type="button"
          className="ws-btn"
          data-testid="relationship-archive"
          onClick={() => {
            setError(null);
            setMode("archive");
          }}
        >
          Archive
        </button>
      ) : null}
      {canEdit ? (
        <button
          type="button"
          className="ws-btn border border-[var(--dusty-rose)] text-[var(--dusty-rose)]"
          data-testid="relationship-delete"
          onClick={() => {
            setError(null);
            setMode("delete");
          }}
        >
          Delete
        </button>
      ) : null}

      {mode
        ? createPortal(
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="retention-title"
            data-testid="retention-dialog"
            className="w-full max-w-md rounded-lg border border-[var(--htc-border)] bg-[var(--htc-warm-white)] p-5 shadow-lg"
          >
            <h2 id="retention-title" className="font-heading text-lg text-[var(--htc-forest)]">
              {title}
            </h2>
            <div className="mt-3 text-sm leading-relaxed text-[var(--htc-text)]">{body}</div>
            {error ? (
              <p className="mt-3 text-sm text-[var(--dusty-rose)]" data-testid="retention-error">
                {error}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="ws-btn"
                data-testid="retention-cancel"
                disabled={pending}
                onClick={() => {
                  if (pending) return;
                  setMode(null);
                  setError(null);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="retention-confirm"
                disabled={pending}
                className={
                  mode === "delete"
                    ? "ws-btn border border-[var(--dusty-rose)] bg-[var(--dusty-rose)] text-white disabled:opacity-60"
                    : "ws-btn-primary disabled:opacity-60"
                }
                onClick={() => void confirm()}
              >
                {pending
                  ? "Saving…"
                  : mode === "delete"
                    ? "Delete permanently"
                    : mode === "restore"
                      ? "Restore"
                      : "Archive"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )
        : null}
    </div>
  );
}
