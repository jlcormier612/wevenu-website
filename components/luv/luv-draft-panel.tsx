"use client";

/**
 * LuvDraftPanel — Luv Phase 2: Draft a follow-up.
 *
 * Generates AI-powered email drafts for coordinator review.
 * Coordinator reviews, edits, and sends manually.
 * Luv never sends anything.
 */

import * as React from "react";

import { ArrowRight, Check, ChevronDown, ChevronRight, ClipboardCopy, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  generateFollowUpDraftAction,
  deleteDraftAction,
  updateDraftStatusAction,
} from "@/app/(app)/leads/[id]/luv-actions";
import { LuvHeart } from "@/components/dashboard/luv-widget";
import { ContextualLuvObservationsPanel } from "@/components/luv/contextual-observations-panel";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  applyDiscardResult,
  draftHistoryDrafts,
  lifecycleWithdrawnDrafts,
  pendingReviewDrafts,
  withDraftStatus,
  withoutDraft,
} from "@/lib/luv/draft-status";
import { isInternalLifecycleGuardrailCopy, LUV_FOLLOW_UP_DRAFT_UNAVAILABLE } from "@/lib/luv/luv-panel-copy";
import { resolveFollowUpDraftRedundancy } from "@/lib/luv/draft-redundancy";
import type { LuvDraft } from "@/lib/luv/drafts";
import type { LuvObservation } from "@/lib/luv/types";
import type { Lead } from "@/lib/leads/types";

const DUSTY_ROSE = "#D8A7AA";

function DraftCard({
  draft,
  leadId,
  linkedClientId,
  onDiscard,
  onAccepted,
  onUseDraft,
}: {
  draft: LuvDraft;
  leadId: string;
  linkedClientId?: string | null;
  onDiscard: (id: string) => void;
  onAccepted: (id: string) => void;
  /** Bridge into Messages — does NOT mark complete until send succeeds. */
  onUseDraft?: (draftId: string, subject: string | null, body: string) => void;
}) {
  const [subject, setSubject] = React.useState(draft.subject ?? "");
  const [body, setBody] = React.useState(draft.content);
  const [copied, setCopied] = React.useState(false);
  const [discarding, startDiscard] = React.useTransition();

  async function handleCopy() {
    const result = await updateDraftStatusAction(draft.id, leadId, "accepted", linkedClientId);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    const full = draft.subject ? `Subject: ${subject}\n\n${body}` : body;
    await navigator.clipboard.writeText(full);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onAccepted(draft.id);
  }

  function handleDiscard() {
    startDiscard(async () => {
      const result = await deleteDraftAction(draft.id, leadId, linkedClientId);
      const next = applyDiscardResult([draft], draft.id, result);
      if (next.error) {
        toast.error(next.error);
        return;
      }
      onDiscard(draft.id);
    });
  }

  return (
    <div className="rounded-sm border border-[#D8A7AA]/30 bg-[#D8A7AA]/5 p-4 space-y-3">
      <div className="flex items-center gap-1.5">
        <LuvHeart size={12} />
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          Luv drafted this follow-up
        </p>
        <span className="ml-auto text-[10px] text-muted-foreground">
          {new Date(draft.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
        </span>
      </div>

      {draft.subject != null && (
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Subject line</Label>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-heading focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
      )}

      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">Email body — edit freely before copying</Label>
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={10}
          className="font-sans text-sm leading-relaxed resize-none"
        />
      </div>

      <p className="text-[11px] text-muted-foreground">
        💗 Review, personalize, and copy to your email client. Luv does not send anything.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {onUseDraft && (
          <Button type="button" size="sm"
            style={{ borderColor: `${DUSTY_ROSE}60`, background: `color-mix(in oklch, ${DUSTY_ROSE} 15%, var(--card))`, color: "var(--heading)" }}
            className="hover:opacity-90"
            onClick={() => onUseDraft(draft.id, subject || null, body)}>
            <ArrowRight className="mr-1 h-3.5 w-3.5" /> Send this →
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={handleCopy}
          className={copied ? "border-success text-success" : ""}>
          {copied
            ? <><Check className="mr-1 h-3.5 w-3.5" />Copied!</>
            : <><ClipboardCopy className="mr-1 h-3.5 w-3.5" />Copy</>}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={handleDiscard} disabled={discarding}
          className="text-muted-foreground">
          {discarding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          <span className="ml-1">{discarding ? "Discarding…" : "Discard"}</span>
        </Button>
      </div>
    </div>
  );
}

function PastDraftRow({
  draft, leadId, linkedClientId, onRestore,
}: {
  draft: LuvDraft;
  leadId: string;
  linkedClientId?: string | null;
  onRestore: (d: LuvDraft) => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [restoring, startRestore] = React.useTransition();
  const date = new Date(draft.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  function handleRestore() {
    startRestore(async () => {
      await updateDraftStatusAction(draft.id, leadId, "accepted", linkedClientId);
      onRestore({ ...draft, status: "pending_review" });
    });
  }

  return (
    <div className="rounded-lg border border-border bg-card">
      <button type="button" onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted/30 transition-colors rounded-lg">
        {expanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        <span className="flex-1 text-xs text-muted-foreground truncate">
          {draft.subject ?? draft.content.slice(0, 60) + "…"}
        </span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{date}</span>
      </button>
      {expanded && (
        <div className="border-t border-border px-3 pb-3 pt-2 space-y-2">
          {draft.subject && <p className="text-xs font-medium text-heading">Subject: {draft.subject}</p>}
          <p className="text-xs text-muted-foreground whitespace-pre-line leading-relaxed">{draft.content}</p>
          <Button type="button" variant="outline" size="sm" onClick={handleRestore} disabled={restoring}>
            {restoring ? <><Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />Restoring…</> : <><RotateCcw className="mr-1 h-3.5 w-3.5" />Restore to review</>}
          </Button>
        </div>
      )}
    </div>
  );
}

export function LuvDraftPanel({
  lead,
  initialDrafts,
  onUseDraft,
  autoGenerateDraftType,
  completedDraftId,
  contextualObservations = [],
  followUpDraftEligible = true,
  followUpDraftIneligibleReason = null,
  /** Increment from parent (e.g. Overview “Ask Luv to draft”) to open drafting. */
  externalDraftRequest = 0,
  /**
   * When false, skip Noticed here — lead Overview already renders it once.
   * Default true for standalone mounts (events/contracts).
   */
  showContextualObservations = true,
}: {
  lead: Lead & { linkedClientId?: string | null };
  initialDrafts: LuvDraft[];
  /** Opens Messages with this draft; completion happens only after send succeeds. */
  onUseDraft?: (draftId: string, subject: string | null, body: string) => void;
  autoGenerateDraftType?: string;  // e.g. "follow_up_email" from ?luv= URL param
  /** Set by lead-detail after an authoritative Messages send for this draft. */
  completedDraftId?: string | null;
  /** L3 WHAT/WHY/NEXT insights for this lead (S3/S4 and related). */
  contextualObservations?: LuvObservation[];
  /**
   * Draft capability (not proactive recommendation).
   * When false, hide the owner draft CTA (lost/archived/etc.).
   */
  followUpDraftEligible?: boolean;
  /** Accurate capability-block explanation — never invents outreach/stage. */
  followUpDraftIneligibleReason?: string | null;
  externalDraftRequest?: number;
  showContextualObservations?: boolean;
}) {
  // Auto-trigger draft generation when arriving via a Luv recommendation link
  const [allDrafts, setAllDrafts] = React.useState(initialDrafts);
  const [generating, startGenerate] = React.useTransition();
  const autoTriggered = React.useRef(false);
  const lastExternalDraftRequest = React.useRef(0);

  // Auto-generate draft when arriving from a Luv recommendation (?luv=follow_up_email)
  // Never auto-generate when the shared eligibility gate says SILENCE / no_outreach.
  React.useEffect(() => {
    if (
      autoGenerateDraftType
      && followUpDraftEligible
      && !autoTriggered.current
      && !generating
    ) {
      autoTriggered.current = true;
      handleGenerate(); // uses the default follow_up_email type
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenerateDraftType, followUpDraftEligible]);

  // Overview / same-record CTA: switch into this panel then generate once per request.
  React.useEffect(() => {
    if (
      externalDraftRequest > 0
      && externalDraftRequest !== lastExternalDraftRequest.current
      && followUpDraftEligible
      && !generating
    ) {
      lastExternalDraftRequest.current = externalDraftRequest;
      handleGenerate();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalDraftRequest, followUpDraftEligible]);

  // Successful send (or copy) completed this draft — leave PENDING REVIEW immediately.
  React.useEffect(() => {
    if (!completedDraftId) return;
    setAllDrafts((p) => withDraftStatus(p, completedDraftId, "accepted"));
  }, [completedDraftId]);

  const pendingDrafts = pendingReviewDrafts(allDrafts);
  const withdrawnDrafts = lifecycleWithdrawnDrafts(allDrafts);
  const pastDrafts = draftHistoryDrafts(allDrafts);

  // UI mirror of server redundancy — uses already-loaded pending drafts only (no GET AI).
  const pendingRedundancy = resolveFollowUpDraftRedundancy({
    actionablePendingFollowUpCount: pendingDrafts.length,
  });
  const [outboundRedundancyReason, setOutboundRedundancyReason] = React.useState<string | null>(
    null,
  );
  const redundancyBlocksGenerate =
    pendingRedundancy.block || Boolean(outboundRedundancyReason);
  const redundancyExplain =
    pendingRedundancy.reason
    ?? outboundRedundancyReason
    ?? null;

  function handleGenerate() {
    if (pendingRedundancy.block) {
      toast.message(pendingRedundancy.reason ?? "Review the pending draft below.");
      return;
    }
    startGenerate(async () => {
      try {
        const result = await generateFollowUpDraftAction(lead);
        if (result.ok) {
          setOutboundRedundancyReason(null);
          setAllDrafts((p) => [result.draft, ...p]);
          toast.success("Luv drafted a follow-up for you to review.");
        } else {
          const msg = result.message ?? "Luv couldn't generate a draft right now.";
          // Surface recent-outbound redundancy from the authoritative server gate.
          if (/reached out recently|already a follow-up draft/i.test(msg)) {
            setOutboundRedundancyReason(msg);
          }
          toast.error(msg);
        }
      } catch {
        toast.error("Luv couldn't generate a draft right now. Please try again.");
      }
    });
  }

  function handleDiscard(id: string) {
    setAllDrafts((p) => withoutDraft(p, id));
  }

  function handleAccepted(id: string) {
    setAllDrafts((p) => withDraftStatus(p, id, "accepted"));
  }

  function handleRestore(updated: LuvDraft) {
    setAllDrafts((p) => p.map((d) => d.id === updated.id ? updated : d));
  }

  return (
    <div className="space-y-5">
      {showContextualObservations ? (
        <ContextualLuvObservationsPanel
          observations={contextualObservations}
          currentPath={`/leads/${lead.id}`}
          onSameRecordDraft={() => void handleGenerate()}
          sameRecordDraftBusy={generating}
          sameRecordDraftEligible={followUpDraftEligible && !redundancyBlocksGenerate}
          sameRecordDraftIneligibleReason={
            redundancyBlocksGenerate
              ? (redundancyExplain ?? undefined)
              : (followUpDraftIneligibleReason ?? undefined)
          }
        />
      ) : null}

      {/* Owner-initiated draft capability — independent of proactive recommendations */}
      {followUpDraftEligible && redundancyBlocksGenerate && redundancyExplain ? (
      <div
        className="rounded-sm border border-[#D8A7AA]/25 bg-[#D8A7AA]/5 px-4 py-4"
        data-testid="luv-draft-redundancy-blocked"
      >
        <div className="flex items-start gap-3">
          <LuvHeart size={16} />
          <div className="space-y-1">
            <p className="text-sm font-medium text-heading">
              {pendingRedundancy.block
                ? "Review your pending follow-up draft"
                : "Another draft isn’t needed right now"}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {redundancyExplain}
            </p>
            {pendingRedundancy.block ? (
              <p className="text-xs text-muted-foreground leading-relaxed">
                Open the pending draft below to edit, copy, or send. Manual Messages stay available anytime.
              </p>
            ) : null}
          </div>
        </div>
      </div>
      ) : null}
      {followUpDraftEligible && !redundancyBlocksGenerate && (
      <div className="rounded-sm border border-[#D8A7AA]/25 bg-[#D8A7AA]/5 px-4 py-4">
        <div className="flex items-start gap-3">
          <LuvHeart size={16} />
          <div className="space-y-1">
            <p className="text-sm font-medium text-heading">Ask Luv to draft a follow-up</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Luv will draft a personalized follow-up using your preferred writing tone and the
              available inquiry details. You review, edit, and send it yourself.
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <Button type="button" size="sm" onClick={handleGenerate} disabled={generating}
            style={{ borderColor: `${DUSTY_ROSE}60`, background: `color-mix(in oklch, ${DUSTY_ROSE} 15%, var(--card))`, color: "var(--heading)" }}
            className="hover:opacity-90"
            data-testid="luv-draft-generate-cta">
            {generating
              ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Luv is drafting…</>
              : <><LuvHeart size={12} /><span className="ml-1.5">Draft a follow-up email</span></>}
          </Button>
        </div>
      </div>
      )}
      {/* Lifecycle/capability blocks are already explained by CardDescription
          (luvPanelDescription). Only show a distinct in-panel reason when it
          adds non-duplicative, non-guardrail detail. */}
      {!followUpDraftEligible
        && followUpDraftIneligibleReason
        && !isInternalLifecycleGuardrailCopy(followUpDraftIneligibleReason)
        && followUpDraftIneligibleReason !== LUV_FOLLOW_UP_DRAFT_UNAVAILABLE ? (
        <p className="text-sm text-muted-foreground leading-relaxed" data-testid="luv-follow-up-ineligible">
          {followUpDraftIneligibleReason}
        </p>
      ) : null}

      {/* Pending drafts */}
      {pendingDrafts.length > 0 && (
        <div className="space-y-4">
          <Separator />
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pending review</p>
          {pendingDrafts.map((draft) => (
            <DraftCard
              key={draft.id}
              draft={draft}
              leadId={lead.id}
              linkedClientId={lead.linkedClientId}
              onDiscard={handleDiscard}
              onAccepted={handleAccepted}
              onUseDraft={onUseDraft}
            />
          ))}
        </div>
      )}

      {/* Lifecycle-superseded drafts — retained, not actionable, not deleted */}
      {withdrawnDrafts.length > 0 && (
        <div className="space-y-2" data-testid="luv-lifecycle-withdrawn-drafts">
          <Separator />
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            No longer applicable
          </p>
          {withdrawnDrafts.map((draft) => (
            <div
              key={draft.id}
              className="rounded-sm border border-border bg-muted/20 px-3 py-2.5 space-y-1"
            >
              <p className="text-xs font-medium text-heading truncate">
                {draft.subject ?? draft.content.slice(0, 72)}
              </p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                {draft.lifecycleWithdrawal?.reason && !isInternalLifecycleGuardrailCopy(draft.lifecycleWithdrawal.reason)
                  ? draft.lifecycleWithdrawal.reason
                  : "This draft is no longer applicable for the current relationship."}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Past drafts (accepted / used only — discarded drafts are deleted) */}
      {pastDrafts.length > 0 && (
        <div className="space-y-2">
          <Separator />
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Draft history ({pastDrafts.length})
          </p>
          {pastDrafts.map((draft) => (
            <PastDraftRow
              key={draft.id}
              draft={draft}
              leadId={lead.id}
              linkedClientId={lead.linkedClientId}
              onRestore={handleRestore}
            />
          ))}
        </div>
      )}
    </div>
  );
}
