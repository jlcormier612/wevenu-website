"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { exitGuidedResourceSetupNotApplicableAction } from "@/app/(app)/setup-hub/make-htc-yours/guided-resources/actions";
import { Button } from "@/components/ui/button";
import { PHASE_B1_M02_ROUTES } from "@/lib/setup-hub/phase-b1-routes";
import type { GuidedResourceSetupState } from "@/lib/setup-hub/guided-resource-setup";

/**
 * Optional entry point on Make HTC yours — not a milestone card.
 */
export function GuidedResourceSetupCard({ initial }: { initial: GuidedResourceSetupState }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);

  const statusLine =
    initial.status === "exited_not_applicable"
      ? "Not applicable to your venue."
      : initial.status === "completed"
        ? "You've finished your guided setup."
        : initial.status === "in_progress"
          ? "In progress — pick up where you left off."
          : null;

  const primaryLabel =
    initial.status === "completed"
      ? "Review my setup"
      : initial.status === "in_progress"
        ? "Continue setup"
        : "Help me get set up";

  async function handleNotApplicable() {
    setBusy(true);
    const result = await exitGuidedResourceSetupNotApplicableAction();
    setBusy(false);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    toast.success("Got it — we won’t keep prompting for this assistance.");
    router.refresh();
  }

  return (
    <section
      className="rounded-xl border border-border bg-card px-4 py-5 sm:px-5"
      data-testid="guided-resource-setup-card"
      aria-labelledby="guided-resource-setup-heading"
    >
      <div className="space-y-1">
        <h3
          id="guided-resource-setup-heading"
          className="font-heading text-lg font-medium tracking-tight text-heading"
        >
          Need help setting up what you provide?
        </h3>
        <p className="text-sm text-muted-foreground">
          Whether you provide tables and chairs, linens, catering or other services, we&apos;ll help
          you get everything ready for your events. Skip anything that doesn&apos;t apply to your
          venue.
        </p>
        {statusLine ? (
          <p className="text-xs text-muted-foreground" data-testid="guided-resource-setup-status">
            {statusLine}
          </p>
        ) : null}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {initial.status !== "exited_not_applicable" ? (
          <Button
            type="button"
            render={<Link href={PHASE_B1_M02_ROUTES.guidedResources} />}
            data-testid="guided-resource-help-me"
          >
            {primaryLabel}
          </Button>
        ) : null}
        {initial.status === "not_started" ? (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={handleNotApplicable}
            data-testid="guided-resource-not-applicable"
          >
            Not applicable to my venue
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            render={<Link href={`${PHASE_B1_M02_ROUTES.guidedResources}?view=questions`} />}
            data-testid="guided-resource-change-answers"
          >
            {initial.status === "exited_not_applicable" ? "Change my answer" : "Change my answers"}
          </Button>
        )}
      </div>
    </section>
  );
}
