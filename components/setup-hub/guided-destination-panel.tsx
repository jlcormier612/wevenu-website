"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { acknowledgeGuidedActivityAction } from "@/app/(app)/setup-hub/make-htc-yours/guided-resources/actions";
import { Button } from "@/components/ui/button";
import {
  GUIDED_DESTINATION_COPY,
  GUIDED_SETUP_PLAN_PATH,
  parseGuidedActivityParam,
  type GuidedActivityId,
} from "@/lib/setup-hub/guided-resource-setup";

/**
 * Compact guidance shown on Library destinations opened from guided setup.
 * Only renders when from=setup-hub and a known guided activity is present.
 */
export function GuidedDestinationPanel({
  activityId,
  confirmLeave,
}: {
  activityId?: GuidedActivityId;
  /** When provided, leaving via finish/later asks before discarding unsaved work. */
  confirmLeave?: () => boolean;
}) {
  return (
    <Suspense fallback={null}>
      <GuidedDestinationPanelInner activityId={activityId} confirmLeave={confirmLeave} />
    </Suspense>
  );
}

function GuidedDestinationPanelInner({
  activityId,
  confirmLeave,
}: {
  activityId?: GuidedActivityId;
  confirmLeave?: () => boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  if (params.get("from") !== "setup-hub") return null;

  const fromReturn = params.get("setupReturn") ?? "";
  const activityFromReturn = (() => {
    try {
      const q = fromReturn.includes("?") ? fromReturn.slice(fromReturn.indexOf("?") + 1) : "";
      return parseGuidedActivityParam(new URLSearchParams(q).get("activity"));
    } catch {
      return null;
    }
  })();

  const activity = activityId ?? activityFromReturn ?? parseGuidedActivityParam(params.get("guidedActivity"));
  if (!activity) return null;

  const copy = GUIDED_DESTINATION_COPY[activity];

  async function acknowledge(progress: "done" | "later") {
    if (confirmLeave && !confirmLeave()) return;
    setBusy(true);
    const result = await acknowledgeGuidedActivityAction({ activityId: activity!, progress });
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const returnPath =
      params.get("setupReturn")?.startsWith("/setup-hub/")
        ? params.get("setupReturn")!
        : `${GUIDED_SETUP_PLAN_PATH}?view=plan&activity=${encodeURIComponent(activity!)}`;
    router.push(returnPath);
    router.refresh();
  }

  return (
    <section
      className="rounded-xl border border-border bg-card px-4 py-3 space-y-2"
      data-testid="guided-destination-panel"
      data-activity={activity}
    >
      <h3 className="text-sm font-semibold text-heading">{copy.heading}</h3>
      <p className="text-sm text-muted-foreground">{copy.body}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={() => acknowledge("done")}
          data-testid="guided-destination-finished"
        >
          I&apos;m finished with this activity
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => acknowledge("later")}
          data-testid="guided-destination-later"
        >
          I&apos;ll do this later
        </Button>
      </div>
    </section>
  );
}
