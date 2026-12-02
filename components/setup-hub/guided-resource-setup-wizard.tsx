"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { Check, Circle, Clock } from "lucide-react";
import { toast } from "sonner";

import { saveGuidedResourceSetupAction } from "@/app/(app)/setup-hub/make-htc-yours/guided-resources/actions";
import { Button } from "@/components/ui/button";
import {
  GUIDED_ACTIVITY_IDS,
  GUIDED_ANSWER_OPTIONS,
  GUIDED_CATEGORY_LABELS,
  GUIDED_CATEGORY_QUESTIONS,
  GUIDED_RESOURCE_CATEGORIES,
  buildGuidedSetupPlan,
  guidedActivePlanActivities,
  guidedLaterPlanActivities,
  parseGuidedActivityParam,
  pickRecommendedGuidedActivityId,
  planFullyComplete,
  planHasUnresolvedDeferred,
  providesFromDispositions,
  type GuidedActivityId,
  type GuidedActivityProgress,
  type GuidedCategoryDisposition,
  type GuidedPlanActivity,
  type GuidedResourceCategory,
  type GuidedResourceSetupState,
} from "@/lib/setup-hub/guided-resource-setup";
import { PHASE_B1_M02_ROUTES } from "@/lib/setup-hub/phase-b1-routes";

type WizardView = "questions" | "plan" | "done" | "deferred";

function initialQuestionIndex(dispositions: GuidedResourceSetupState["dispositions"]): number {
  const firstMissing = GUIDED_RESOURCE_CATEGORIES.findIndex((c) => !dispositions[c]);
  return firstMissing === -1 ? 0 : firstMissing;
}

function StatusIcon({ progress }: { progress: GuidedActivityProgress }) {
  if (progress === "done") {
    return <Check className="size-4 text-primary" aria-hidden />;
  }
  if (progress === "later") {
    return <Clock className="size-4 text-muted-foreground" aria-hidden />;
  }
  return <Circle className="size-4 text-muted-foreground" aria-hidden />;
}

export function GuidedResourceSetupWizard({
  initial,
  nextStepHints,
}: {
  initial: GuidedResourceSetupState;
  nextStepHints: {
    hasInventoryItems: boolean;
    hasConfiguredInventoryQty: boolean;
    hasConfiguredLinensQty?: boolean;
    hasOfferings: boolean;
    hasPackages: boolean;
    hasFloorPlanTemplates: boolean;
    hasEventOrderTemplates?: boolean;
  };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const viewParam = searchParams.get("view");
  const focusActivity = parseGuidedActivityParam(searchParams.get("activity"));

  const [dispositions, setDispositions] = React.useState(initial.dispositions);
  const [activityProgress, setActivityProgress] = React.useState(initial.activityProgress ?? {});
  const [questionIndex, setQuestionIndex] = React.useState(() => initialQuestionIndex(initial.dispositions));
  const [busy, setBusy] = React.useState(false);

  const allAnswered = GUIDED_RESOURCE_CATEGORIES.every((c) => Boolean(dispositions[c]));

  const plan = React.useMemo(
    () =>
      buildGuidedSetupPlan({
        dispositions,
        activityProgress,
        hasConfiguredInventoryQty: nextStepHints.hasConfiguredInventoryQty,
        hasConfiguredLinensQty: nextStepHints.hasConfiguredLinensQty,
        hasOfferings: nextStepHints.hasOfferings,
        hasFloorPlanTemplates: nextStepHints.hasFloorPlanTemplates,
        hasEventOrderTemplates: nextStepHints.hasEventOrderTemplates,
      }),
    [dispositions, activityProgress, nextStepHints],
  );

  const [view, setView] = React.useState<WizardView>(() => {
    if (viewParam === "questions") return "questions";
    if (viewParam === "plan" || focusActivity) return "plan";
    if (initial.status === "completed" && planFullyComplete(plan)) return "done";
    if (initial.status === "completed" || initial.lastStep === "plan" || initial.lastStep === "next-steps") {
      return planHasUnresolvedDeferred(plan) && planFullyComplete(plan) === false ? "deferred" : "plan";
    }
    if (initial.status === "exited_not_applicable") return "questions";
    if (allAnswered) return "plan";
    return "questions";
  });

  const urlView =
    viewParam === "questions" || viewParam === "plan" || viewParam === "done" || viewParam === "deferred"
      ? viewParam
      : null;
  const activeView = urlView ?? view;

  const currentCategory: GuidedResourceCategory = GUIDED_RESOURCE_CATEGORIES[questionIndex];
  const currentAnswer = dispositions[currentCategory];

  const activeActivities = React.useMemo(() => guidedActivePlanActivities(plan), [plan]);
  const laterActivities = React.useMemo(() => guidedLaterPlanActivities(plan), [plan]);
  const recommendedId = React.useMemo(
    () => pickRecommendedGuidedActivityId(plan, focusActivity),
    [plan, focusActivity],
  );

  function goToView(next: WizardView) {
    setView(next);
    const sp = new URLSearchParams(searchParams.toString());
    sp.set("view", next);
    if (next !== "plan") sp.delete("activity");
    router.replace(`${PHASE_B1_M02_ROUTES.guidedResources}?${sp.toString()}`, { scroll: false });
  }

  // Serialize saves so rapid quiet advances cannot let an older write overwrite a newer one.
  const persistChainRef = React.useRef<Promise<boolean>>(Promise.resolve(true));

  async function persist(
    partial: {
      status: GuidedResourceSetupState["status"];
      lastStep: string;
      dispositions?: GuidedResourceSetupState["dispositions"];
      activityProgress?: GuidedResourceSetupState["activityProgress"];
    },
    opts?: { quiet?: boolean },
  ) {
    const run = async () => {
      if (!opts?.quiet) setBusy(true);
      const nextDispositions = partial.dispositions ?? dispositions;
      const result = await saveGuidedResourceSetupAction({
        status: partial.status,
        provides: providesFromDispositions(nextDispositions),
        dispositions: nextDispositions,
        lastStep: partial.lastStep,
        activityProgress: partial.activityProgress ?? activityProgress,
      });
      if (!opts?.quiet) setBusy(false);
      if (!result.ok) {
        toast.error(result.message);
        return false;
      }
      if (!opts?.quiet) router.refresh();
      return true;
    };
    const next = persistChainRef.current.then(run, run);
    persistChainRef.current = next.then(
      () => true,
      () => true,
    );
    return next;
  }

  async function handleExitNotApplicable() {
    const ok = await persist({
      status: "exited_not_applicable",
      lastStep: "exit",
      dispositions: {},
      activityProgress: {},
    });
    if (ok) {
      toast.success("Got it — this assistance is turned off for now.");
      router.push(PHASE_B1_M02_ROUTES.overview);
    }
  }

  function selectAnswer(value: GuidedCategoryDisposition) {
    setDispositions((prev) => ({ ...prev, [currentCategory]: value }));
  }

  async function handleContinueQuestion() {
    if (!currentAnswer) {
      toast.message("Choose an answer to continue.");
      return;
    }
    // Snapshot the answered state before advancing so quiet saves cannot drop the choice.
    const snapshot = { ...dispositions, [currentCategory]: currentAnswer };
    const nextIndex = questionIndex + 1;
    if (nextIndex < GUIDED_RESOURCE_CATEGORIES.length) {
      // Advance immediately so Continue isn't blocked on network; persist is queued.
      setQuestionIndex(nextIndex);
      void persist(
        {
          status: "in_progress",
          lastStep: `question-${nextIndex + 1}`,
          dispositions: snapshot,
        },
        { quiet: true },
      );
      return;
    }
    goToView("plan");
    void persist(
      {
        status: "in_progress",
        lastStep: "plan",
        dispositions: snapshot,
      },
      { quiet: true },
    );
  }

  async function handleBackQuestion() {
    if (questionIndex === 0) {
      router.push(PHASE_B1_M02_ROUTES.overview);
      return;
    }
    setQuestionIndex((i) => i - 1);
  }

  async function markActivity(id: GuidedActivityId, progress: GuidedActivityProgress) {
    const next = { ...activityProgress, [id]: progress };
    setActivityProgress(next);
    const nextPlan = buildGuidedSetupPlan({
      dispositions,
      activityProgress: next,
      hasConfiguredInventoryQty: nextStepHints.hasConfiguredInventoryQty,
      hasConfiguredLinensQty: nextStepHints.hasConfiguredLinensQty,
      hasOfferings: nextStepHints.hasOfferings,
      hasFloorPlanTemplates: nextStepHints.hasFloorPlanTemplates,
      hasEventOrderTemplates: nextStepHints.hasEventOrderTemplates,
    });
    const fullyDone = planFullyComplete(nextPlan);
    const hasDeferred = planHasUnresolvedDeferred(nextPlan);
    const status = fullyDone ? "completed" : "in_progress";
    const ok = await persist({
      status,
      lastStep: fullyDone ? "done" : hasDeferred ? "deferred" : "plan",
      activityProgress: next,
    });
    if (!ok) return;
    if (fullyDone) goToView("done");
    else if (hasDeferred && nextPlan.every((a) => a.progress === "done" || a.progress === "later")) {
      goToView("deferred");
    } else {
      goToView("plan");
    }
  }

  async function saveAndReturn() {
    const hasDeferred = planHasUnresolvedDeferred(plan);
    const fullyDone = planFullyComplete(plan);
    const ok = await persist({
      status: fullyDone ? "completed" : "in_progress",
      lastStep: fullyDone ? "done" : hasDeferred ? "deferred" : "plan",
    });
    if (ok) router.push(PHASE_B1_M02_ROUTES.overview);
  }

  if (activeView === "questions") {
    return (
      <div className="space-y-6" data-testid="guided-resource-setup-wizard" data-step="questions">
        <section className="space-y-4 rounded-xl border border-border bg-card px-4 py-5 sm:px-5">
          <p className="text-xs text-muted-foreground" data-testid="guided-question-progress">
            Question {questionIndex + 1} of {GUIDED_RESOURCE_CATEGORIES.length}
          </p>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {GUIDED_CATEGORY_LABELS[currentCategory]}
          </p>
          <h3 className="font-heading text-lg font-medium text-heading" data-testid={`guided-question-${currentCategory}`}>
            {GUIDED_CATEGORY_QUESTIONS[currentCategory]}
          </h3>
          <div className="space-y-2" role="radiogroup" aria-label={GUIDED_CATEGORY_QUESTIONS[currentCategory]}>
            {GUIDED_ANSWER_OPTIONS.map((opt) => {
              const id = `${currentCategory}-${opt.value}`;
              return (
                <label
                  key={opt.value}
                  htmlFor={id}
                  className="flex cursor-pointer gap-3 rounded-lg border border-border px-3 py-3 hover:bg-muted/30 has-[:checked]:border-primary/40 has-[:checked]:bg-muted/20"
                >
                  <input
                    id={id}
                    type="radio"
                    name={`answer-${currentCategory}`}
                    className="mt-1"
                    checked={currentAnswer === opt.value}
                    onChange={() => selectAnswer(opt.value)}
                    data-testid={`guided-answer-${currentCategory}-${opt.value}`}
                  />
                  <span className="text-sm font-medium text-heading">{opt.label}</span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button type="button" variant="outline" disabled={busy} onClick={handleBackQuestion} data-testid="guided-question-back">
              Back
            </Button>
            <Button
              type="button"
              disabled={busy || !currentAnswer}
              onClick={handleContinueQuestion}
              data-testid="guided-question-continue"
            >
              Continue
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={handleExitNotApplicable}
              data-testid="guided-none-applies"
            >
              None of this applies to my venue
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (activeView === "done") {
    return (
      <div className="space-y-6" data-testid="guided-resource-setup-wizard" data-step="done">
        <section className="space-y-4 rounded-xl border border-border bg-card px-4 py-5 sm:px-5">
          <div className="flex flex-wrap gap-2">
            <Button type="button" render={<Link href={PHASE_B1_M02_ROUTES.overview} />} data-testid="guided-return-overview">
              Return to Make HTC yours
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => goToView("plan")}
              data-testid="guided-review-setup"
            >
              Review my setup
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (activeView === "deferred") {
    return (
      <div className="space-y-6" data-testid="guided-resource-setup-wizard" data-step="deferred">
        <section className="space-y-4 rounded-xl border border-border bg-card px-4 py-5 sm:px-5">
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={saveAndReturn} disabled={busy} data-testid="guided-return-overview">
              Return to Make HTC yours
            </Button>
            <Button type="button" variant="outline" onClick={() => goToView("plan")}>
              Review my setup
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="guided-resource-setup-wizard" data-step="plan">
      <PlanSection
        activities={activeActivities}
        recommendedId={recommendedId}
        busy={busy}
        onMark={markActivity}
      />

      {laterActivities.length > 0 ? (
        <section className="space-y-3" data-testid="guided-plan-later">
          <h3 className="text-sm font-semibold text-heading">For later</h3>
          <PlanSection
            activities={laterActivities}
            recommendedId={null}
            busy={busy}
            onMark={markActivity}
            compact
          />
        </section>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={saveAndReturn} data-testid="guided-save-return">
          Save progress and return to Make HTC yours
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setQuestionIndex(0);
            goToView("questions");
          }}
          data-testid="guided-change-answers"
        >
          Change my answers
        </Button>
      </div>
    </div>
  );
}

function PlanSection({
  activities,
  recommendedId,
  busy,
  onMark,
  compact = false,
}: {
  activities: GuidedPlanActivity[];
  recommendedId: GuidedActivityId | null;
  busy: boolean;
  onMark: (id: GuidedActivityId, progress: GuidedActivityProgress) => void;
  compact?: boolean;
}) {
  if (activities.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="guided-plan-empty">
        Based on your answers, there&apos;s nothing extra to set up right now.
      </p>
    );
  }

  return (
    <ul className="space-y-3">
      {activities.map((activity) => {
        const isDone = activity.progress === "done";
        const isDeferred = activity.progress === "later" || (compact && activity.section === "later");
        const expanded =
          !compact
          && !isDone
          && !isDeferred
          && activity.id === recommendedId
          && activity.progress === "pending";
        return (
          <li
            key={activity.id}
            className="rounded-xl border border-border bg-card px-3 py-3 sm:px-4"
            data-testid={`guided-plan-${activity.id}`}
            data-expanded={expanded ? "true" : "false"}
          >
            <div className="flex gap-3">
              <div className="mt-0.5 shrink-0">
                <StatusIcon progress={activity.progress} />
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-heading">{activity.name}</p>
                    {isDone ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">Completed</p>
                    ) : null}
                    {isDeferred ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">Saved for later</p>
                    ) : null}
                    {expanded ? (
                      <>
                        <p className="mt-1 text-xs font-medium text-primary">Recommended next activity.</p>
                        <p className="mt-1 text-sm text-muted-foreground">{activity.explanation}</p>
                      </>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {isDone ? (
                      <Button type="button" variant="outline" size="sm" render={<Link href={activity.href} />}>
                        Review
                      </Button>
                    ) : isDeferred ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => onMark(activity.id, "pending")}
                        data-testid={`guided-resume-${activity.id}`}
                      >
                        Resume
                      </Button>
                    ) : expanded ? (
                      <Button type="button" render={<Link href={activity.href} />}>
                        {activity.primaryLabel}
                      </Button>
                    ) : (
                      <Button type="button" variant="outline" size="sm" render={<Link href={activity.href} />}>
                        Open
                      </Button>
                    )}
                  </div>
                </div>
                {expanded ? (
                  <div className="flex flex-wrap gap-2">
                    {activity.secondaryHref && activity.secondaryLabel ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        render={<Link href={activity.secondaryHref} />}
                      >
                        {activity.secondaryLabel}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => onMark(activity.id, "later")}
                      data-testid={`guided-later-${activity.id}`}
                    >
                      I&apos;ll do this later
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Exported for tests — activity id list stays in sync with plan builder. */
export const GUIDED_WIZARD_ACTIVITY_IDS = GUIDED_ACTIVITY_IDS;
