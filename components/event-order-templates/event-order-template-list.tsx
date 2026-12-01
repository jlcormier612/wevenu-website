"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, BookPlus, Copy, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  addEventOrderStarterAgainAction,
  createEventOrderTemplateAction, deleteEventOrderTemplateAction,
  duplicateEventOrderTemplateAction, getEventOrderTemplateDetailAction,
  listEventOrderApplyClientGroupsAction,
  setEventOrderTemplateArchivedAction,
} from "@/app/(app)/library/event-order-templates/actions";
import {
  sendEventOrderTemplateAction,
  useEventOrderTemplateAction,
} from "@/app/(app)/events/[id]/event-order-actions";
import { LIBRARY_LABELS, archiveToggleLabel } from "@/components/library/labels";
import { IncompleteTemplateWarningDialog } from "@/components/library/incomplete-template-warning-dialog";
import { LibraryArchivedSection } from "@/components/library/library-archived-section";
import { LibraryAssetCard } from "@/components/library/library-asset-card";
import { LibraryDeleteConfirmDialog } from "@/components/library/library-delete-confirm-dialog";
import {
  TemplateApplyTargetPicker,
  type TemplateApplyClientGroup,
  type TemplateApplyEventTarget,
} from "@/components/library/template-apply-target-picker";
import { partitionArchived } from "@/components/library/partition-archived";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { formatRelative } from "@/lib/leads/constants";
import { TemplateApplyChooser } from "@/components/event-order-templates/apply-event-order-template-sheet";
import { EventOrderCompletenessGuidance } from "@/components/event-order-templates/event-order-completeness-guidance";
import {
  TemplateGroupAnswerChooser,
  initialAnswersForTemplate,
} from "@/components/event-order-templates/template-group-answer-chooser";
import { defaultApplySelections, type TemplateApplySelection } from "@/lib/event-order-templates/offerings";
import { templateHasSelectableGroups } from "@/lib/event-order-templates/selection-definition";
import { EVENT_ORDER_STARTER_MASTERS, type EventOrderStarterMasterKey } from "@/lib/event-order-templates/starters";
import { boundHeadcountForApply } from "@/lib/events/headcount";
import { isEventOrderTemplateUnfinished } from "@/lib/library/template-readiness";
import type { ChoicesAnswers } from "@/lib/client-choices/types";
import type { EventOrderTemplate, EventOrderTemplateWithDetails } from "@/lib/event-order-templates/types";

export function NewEventOrderTemplateButton() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [error, setError] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  function handleCreate() {
    startTransition(async () => {
      const result = await createEventOrderTemplateAction({ name, description });
      if (result.ok) {
        setOpen(false); setName(""); setDescription(""); setError("");
        toast.success("Template created.");
        router.push(`/library/event-order-templates/${result.templateId}`);
      } else setError(result.errors?.name ?? result.message ?? "Could not create template.");
    });
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <Button type="button" onClick={() => setOpen(true)}>+ New Template</Button>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader className="mb-6">
          <SheetTitle>New Event Order Template</SheetTitle>
          <p className="text-sm text-muted-foreground">
            Create a reusable package — package items, couple choices, and follow-ups under each answer.
            Applying it copies a snapshot into an event; it is not itself a client commitment.
          </p>
        </SheetHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-sm font-medium text-heading">Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Wedding — Ceremony &amp; Reception" autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm font-medium text-heading">Description</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Optional" />
          </div>
        </div>
        {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button type="button" disabled={!name.trim() || pending} onClick={handleCreate}>
            {pending ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Creating…</> : "Create"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function StarterMenu({ missingKeys }: { missingKeys: EventOrderStarterMasterKey[] }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();

  if (missingKeys.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button type="button" variant="outline" size="sm" disabled={pending}>
          {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <BookPlus className="mr-1.5 h-4 w-4" />}
          Restore starters
        </Button>
      } />
      <DropdownMenuContent align="end">
        {EVENT_ORDER_STARTER_MASTERS.filter((m) => missingKeys.includes(m.key)).map((m) => (
          <DropdownMenuItem
            key={m.key}
            onClick={() => startTransition(async () => {
              const r = await addEventOrderStarterAgainAction(m.key);
              if (r.ok) {
                toast.success("Starter added — your earlier customizations were left alone.");
                router.refresh();
              } else toast.error(r.message ?? "Could not add starter.");
            })}
          >
            {m.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type EventOrderEventOption = { id: string; name: string; eventDate: string };

type UseStep = "pick" | "lines" | "choices";

function UseOrSendEventOrderSheet({
  template,
  clientGroups,
  open,
  onOpenChange,
  mode,
  loadClientGroupsOnUse = false,
}: {
  template: EventOrderTemplate | null;
  clientGroups: TemplateApplyClientGroup[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "use" | "send";
  loadClientGroupsOnUse?: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = React.useState<UseStep>("pick");
  const [selected, setSelected] = React.useState<TemplateApplyEventTarget | null>(null);
  const [loading, startLoading] = React.useTransition();
  const [pending, startTransition] = React.useTransition();
  const [detail, setDetail] = React.useState<EventOrderTemplateWithDetails | null>(null);
  const [selections, setSelections] = React.useState<TemplateApplySelection[]>([]);
  const [answers, setAnswers] = React.useState<ChoicesAnswers>({});
  const [warnOpen, setWarnOpen] = React.useState(false);
  const [resolvedGroups, setResolvedGroups] = React.useState(clientGroups);
  const [groupsLoading, setGroupsLoading] = React.useState(false);
  const [groupsError, setGroupsError] = React.useState<string | null>(null);
  const [groupsRetry, setGroupsRetry] = React.useState(0);

  React.useEffect(() => {
    setResolvedGroups(clientGroups);
  }, [clientGroups]);

  React.useEffect(() => {
    if (!open) return;
    setStep("pick");
    setSelected(null);
    setDetail(null);
    setSelections([]);
    setAnswers({});
    setWarnOpen(false);
    if (!loadClientGroupsOnUse) return;
    // Prefer post-paint prefetch from the list; only fetch here if still empty or retrying.
    if (resolvedGroups.length > 0 && groupsRetry === 0) {
      setGroupsLoading(false);
      setGroupsError(null);
      return;
    }
    let cancelled = false;
    setGroupsLoading(true);
    setGroupsError(null);
    void listEventOrderApplyClientGroupsAction()
      .then((groups) => {
        if (!cancelled) {
          setResolvedGroups(groups);
          setGroupsLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGroupsLoading(false);
          setGroupsError("Could not load events. Try again.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, loadClientGroupsOnUse, groupsRetry, resolvedGroups.length]);

  function pickEvent(ev: TemplateApplyEventTarget) {
    if (!template) return;
    setSelected(ev);
    setStep("lines");
    startLoading(async () => {
      const loaded = await getEventOrderTemplateDetailAction(template.id);
      setDetail(loaded);
      const applyCount = boundHeadcountForApply(ev.guestCount, ev.guaranteedGuestCount);
      setSelections(loaded ? defaultApplySelections(loaded.lines, applyCount) : []);
      setAnswers(loaded ? initialAnswersForTemplate(loaded) : {});
    });
  }

  const sendBlockedNoGroups =
    mode === "send" && !!detail && !templateHasSelectableGroups(detail);

  function requestApply() {
    if (!selected || !template || !detail) return;
    // Fixed-only templates cannot use Path B Send — route to Use/Apply instead.
    if (sendBlockedNoGroups) {
      runApplyAsUse();
      return;
    }
    if (isEventOrderTemplateUnfinished(detail.lines.length, detail.groups?.length ?? 0)) {
      setWarnOpen(true);
      return;
    }
    runApply();
  }

  function runApplyAsUse() {
    if (!selected || !template || !detail) return;
    setWarnOpen(false);
    startTransition(async () => {
      const result = await useEventOrderTemplateAction(selected.id, template.id, {
        lineSelections: selections,
        answers,
      });
      if (result.ok) {
        toast.success(
          "Template applied to the Event Order. Finalize and Share from the event when ready — Send to client is only for templates with choices.",
        );
        router.push(`/events/${selected.id}#event-order`);
        onOpenChange(false);
      } else {
        toast.error(result.message ?? "Could not apply this template.");
      }
    });
  }

  function runApply() {
    if (!selected || !template) return;
    setWarnOpen(false);
    startTransition(async () => {
      if (mode === "send") {
        const result = await sendEventOrderTemplateAction(selected.id, template.id, {
          lineSelections: selections,
          answers,
        });
        if (result.ok) {
          toast.success("Sent to client for selections.");
          router.push(`/events/${selected.id}`);
          onOpenChange(false);
        } else {
          toast.error(result.message ?? "Could not send this template.");
        }
        return;
      }
      const result = await useEventOrderTemplateAction(selected.id, template.id, {
        lineSelections: selections,
        answers,
      });
      if (result.ok) {
        toast.success(
          templateHasSelectableGroups(detail!)
            ? "Template applied and selections finalized on the Event Order."
            : "Template applied to the event.",
        );
        router.push(`/events/${selected.id}#event-order`);
        onOpenChange(false);
      } else {
        toast.error(result.message ?? "Could not apply this template.");
      }
    });
  }

  const title = mode === "send" ? LIBRARY_LABELS.sendToClient : "Use Template";
  const hasChoiceGroups = Boolean(detail && templateHasSelectableGroups(detail));
  const confirmCta = sendBlockedNoGroups
    ? (pending ? "Applying…" : "Apply to event instead")
    : mode === "send"
      ? (pending ? "Sending…" : "Send to client")
      : (pending ? "Applying…" : "Apply to event");

  function linesContinue() {
    if (!detail) return;
    if (hasChoiceGroups && !sendBlockedNoGroups) {
      setStep("choices");
      return;
    }
    requestApply();
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex h-full max-h-full w-full flex-col gap-0 overflow-hidden sm:max-w-lg">
        <SheetHeader className="mb-4 shrink-0 pr-8">
          <SheetTitle>{title}</SheetTitle>
          {step === "pick" ? (
            <p className="text-sm text-muted-foreground">
              {mode === "send"
                ? <>Choose a client event to send &ldquo;{template?.name}&rdquo; for client selections (requires choice groups).</>
                : <>Choose a client. This starts that booking&apos;s Event Order from &ldquo;{template?.name}&rdquo;.</>}
            </p>
          ) : step === "lines" ? (
            <p className="text-sm text-muted-foreground" data-testid="event-order-use-lines-copy">
              {sendBlockedNoGroups
                ? "This template has fixed offerings only — nothing for the client to select. Confirm included items and staff add-ons, then apply."
                : "Step 1 of 2 — confirm included items and staff add-ons. Couple choice groups come next."}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="event-order-use-choices-copy">
              {mode === "send"
                ? "Step 2 of 2 — choice groups go to the client for selection. Confirm the packet, then send."
                : "Step 2 of 2 — fill couple choice groups on the venue side. No client round-trip."}
            </p>
          )}
        </SheetHeader>

        {step === "pick" ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {groupsLoading ? (
              <p className="text-sm text-muted-foreground py-8 text-center">Loading events…</p>
            ) : groupsError ? (
              <div className="py-8 text-center space-y-3">
                <p className="text-sm text-muted-foreground">{groupsError}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setGroupsRetry((n) => n + 1)}>
                  Try again
                </Button>
              </div>
            ) : (
              <TemplateApplyTargetPicker
                groups={resolvedGroups}
                disabled={pending || loading}
                onSelectEvent={pickEvent}
              />
            )}
          </div>
        ) : selected && template && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto" data-testid="event-order-use-list">
              <div className="rounded-md border border-border bg-muted/30 p-4 space-y-2 text-sm">
                <p><span className="text-muted-foreground">Template</span> · {template.name}</p>
                <p><span className="text-muted-foreground">Client</span> · {selected.clientDisplayName}</p>
                <p><span className="text-muted-foreground">Event</span> · {selected.name} · {selected.eventDate}</p>
              </div>
              {detail ? (
                step === "lines" ? (
                  <div data-testid="event-order-use-lines-step">
                    <TemplateApplyChooser
                      template={detail}
                      selections={selections}
                      onChange={setSelections}
                      guestCount={boundHeadcountForApply(selected?.guestCount, selected?.guaranteedGuestCount)}
                    />
                  </div>
                ) : (
                  <div data-testid="event-order-use-choices-step">
                    <TemplateGroupAnswerChooser
                      template={detail}
                      answers={answers}
                      onChange={setAnswers}
                    />
                  </div>
                )
              ) : (
                <p className="text-sm text-muted-foreground">Loading offerings…</p>
              )}
              <p className="text-xs text-muted-foreground">
                If this event already has a finalized Event Order, applying is blocked. Open orders receive additional structure without replacing existing lines.
              </p>
              {sendBlockedNoGroups && step === "lines" ? (
                <p
                  className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
                  data-testid="event-order-send-fixed-only-notice"
                  role="status"
                >
                  Send to client is for templates with client choices. For a fixed Event Order, apply here, then open the event&apos;s Event Order to Finalize and Share.
                </p>
              ) : null}
              {mode === "send" && detail && !sendBlockedNoGroups ? (
                <EventOrderCompletenessGuidance
                  template={detail}
                  testId="eo-library-send-incomplete"
                />
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-popover pt-4" data-testid="event-order-use-footer">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setStep(step === "choices" ? "lines" : "pick")}
              >
                Back
              </Button>
              {step === "lines" ? (
                <Button
                  type="button"
                  disabled={pending || !detail}
                  onClick={linesContinue}
                  data-testid={
                    sendBlockedNoGroups || !hasChoiceGroups
                      ? (sendBlockedNoGroups ? "event-order-apply-instead" : mode === "send" ? "event-order-send-confirm" : "event-order-apply-confirm")
                      : "event-order-use-continue-choices"
                  }
                >
                  {pending ? (
                    <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />{confirmCta}</>
                  ) : sendBlockedNoGroups || !hasChoiceGroups ? (
                    confirmCta
                  ) : (
                    "Continue to choices"
                  )}
                </Button>
              ) : (
                <Button
                  type="button"
                  disabled={pending || !detail}
                  onClick={requestApply}
                  data-testid={mode === "send" ? "event-order-send-confirm" : "event-order-apply-confirm"}
                >
                  {pending ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />{confirmCta}</> : confirmCta}
                </Button>
              )}
            </div>
          </div>
        )}
        <IncompleteTemplateWarningDialog
          open={warnOpen}
          pending={pending}
          onGoBack={() => setWarnOpen(false)}
          onApplyAnyway={runApply}
        />
      </SheetContent>
    </Sheet>
  );
}

function TemplateCard({
  template, archivedView, onUse, onSend, onDelete,
}: {
  template: EventOrderTemplate;
  archivedView?: boolean;
  onUse: () => void;
  onSend: () => void;
  onDelete: () => void;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = React.useState<string | null>(null);

  async function handleArchiveToggle() {
    setPendingId(template.id);
    const result = await setEventOrderTemplateArchivedAction(template.id, !template.isArchived);
    setPendingId(null);
    if (!result.ok) toast.error(result.message ?? "Could not update template.");
    else toast.success(template.isArchived ? "Template restored." : "Template archived.");
  }

  const isStarter = Boolean(template.sourceMasterKey);

  async function handleDuplicate() {
    setPendingId(template.id);
    const suggested = template.name.replace(/\s*\(Copy\)\s*$/i, "").trim() || template.name;
    const result = await duplicateEventOrderTemplateAction(
      template.id,
      `${suggested} — ${new Date().getFullYear()}`,
    );
    setPendingId(null);
    if (result.ok) {
      toast.success(
        isStarter
          ? "Created your venue’s copy. The original starter is unchanged."
          : "Template duplicated.",
      );
      router.push(`/library/event-order-templates/${result.templateId}`);
    } else toast.error(result.message ?? "Could not duplicate template.");
  }

  return (
    <LibraryAssetCard
      layout="row"
      title={template.name}
      description={template.description}
      meta={`Updated ${formatRelative(template.updatedAt)}`}
      href={archivedView ? undefined : `/library/event-order-templates/${template.id}`}
      isStarter={isStarter}
      isArchived={template.isArchived}
      badges={!isStarter ? <Badge variant="outline" className="text-[10px]">{LIBRARY_LABELS.yourTemplate}</Badge> : undefined}
      primaryActions={archivedView
        ? [
            { id: "preview", label: LIBRARY_LABELS.preview, href: `/library/event-order-templates/${template.id}/preview`, emphasis: "preview" },
            { id: "restore", label: LIBRARY_LABELS.restore, onClick: handleArchiveToggle, emphasis: "edit" },
          ]
        : [
            { id: "preview", label: LIBRARY_LABELS.preview, href: `/library/event-order-templates/${template.id}/preview`, emphasis: "preview" },
            ...(isStarter
              ? [
                  { id: "customize", label: LIBRARY_LABELS.customize, onClick: handleDuplicate, emphasis: "edit" as const },
                  { id: "edit", label: LIBRARY_LABELS.edit, href: `/library/event-order-templates/${template.id}`, emphasis: "edit" as const },
                ]
              : [
                  { id: "edit", label: LIBRARY_LABELS.edit, href: `/library/event-order-templates/${template.id}`, emphasis: "edit" as const },
                ]),
            { id: "use", label: LIBRARY_LABELS.useTemplate, onClick: onUse, emphasis: "use" },
          ]}
      overflowPending={pendingId === template.id}
      overflowItems={archivedView ? [] : [
        // Path B Send lives in overflow so starter rows match other Libraries
        // (Preview / Customize / Edit / Use) without losing the action.
        ...((template.selectableGroupCount ?? 0) > 0
          ? [{ id: "send", label: LIBRARY_LABELS.sendToClient, onClick: onSend }]
          : []),
        ...(!isStarter
          ? [{ id: "duplicate", label: LIBRARY_LABELS.duplicate, onClick: handleDuplicate, icon: <Copy className="mr-2 h-3.5 w-3.5" /> }]
          : []),
        {
          id: "archive",
          label: archiveToggleLabel(template.isArchived),
          onClick: handleArchiveToggle,
          icon: template.isArchived ? <ArchiveRestore className="mr-2 h-3.5 w-3.5" /> : <Archive className="mr-2 h-3.5 w-3.5" />,
        },
        {
          id: "delete",
          label: LIBRARY_LABELS.delete,
          onClick: onDelete,
          destructive: true,
          separatorBefore: true,
          icon: <Trash2 className="mr-2 h-3.5 w-3.5" />,
        },
      ]}
    />
  );
}

export function EventOrderTemplateList({
  templates,
  missingStarterKeys = [],
  clientGroups = [],
  headerCreate = true,
  loadClientGroupsOnUse = false,
}: {
  templates: EventOrderTemplate[];
  missingStarterKeys?: EventOrderStarterMasterKey[];
  clientGroups?: TemplateApplyClientGroup[];
  /** When false, PageHeader owns + New Template. */
  headerCreate?: boolean;
  /** Fetch Use/Send client groups only when a sheet opens. */
  loadClientGroupsOnUse?: boolean;
}) {
  const { active, archived } = partitionArchived(templates, (t) => t.isArchived);
  const [using, setUsing] = React.useState<EventOrderTemplate | null>(null);
  const [sending, setSending] = React.useState<EventOrderTemplate | null>(null);
  const [deleting, setDeleting] = React.useState<EventOrderTemplate | null>(null);
  const [deletePending, setDeletePending] = React.useState(false);
  const [warmClientGroups, setWarmClientGroups] = React.useState(clientGroups);

  React.useEffect(() => {
    setWarmClientGroups(clientGroups);
  }, [clientGroups]);

  // Keep Use/Send subsequent-action ready without putting client groups on the list critical path.
  React.useEffect(() => {
    if (!loadClientGroupsOnUse) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      void listEventOrderApplyClientGroupsAction()
        .then((groups) => {
          if (!cancelled) setWarmClientGroups(groups);
        })
        .catch(() => {
          /* sheet open path still fetches + retries */
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [loadClientGroupsOnUse]);

  async function handleDeleteConfirmed() {
    if (!deleting) return;
    setDeletePending(true);
    const result = await deleteEventOrderTemplateAction(deleting.id);
    setDeletePending(false);
    if (result.ok) {
      toast.success("Template deleted.");
      setDeleting(null);
    } else {
      toast.error(result.message ?? "Could not delete template.");
    }
  }

  function renderCard(t: EventOrderTemplate, archivedView: boolean) {
    return (
      <TemplateCard
        key={t.id} template={t} archivedView={archivedView}
        onUse={() => setUsing(t)}
        onSend={() => setSending(t)}
        onDelete={() => setDeleting(t)}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-2 flex-wrap">
        <StarterMenu missingKeys={missingStarterKeys} />
        {headerCreate ? <NewEventOrderTemplateButton /> : null}
      </div>
      {active.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-sm border border-dashed border-border bg-card/40 py-16 text-center">
          <p className="font-heading text-lg font-medium text-heading">No Event Order Templates yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Create one to reuse how your venue delivers an event — from simple sections to fully priced offerings.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {active.map((t) => renderCard(t, false))}
        </div>
      )}
      <LibraryArchivedSection count={archived.length}>
        <div className="space-y-2">
          {archived.map((t) => renderCard(t, true))}
        </div>
      </LibraryArchivedSection>
      <UseOrSendEventOrderSheet
        mode="use"
        template={using}
        clientGroups={warmClientGroups}
        open={!!using}
        onOpenChange={(o) => { if (!o) setUsing(null); }}
        loadClientGroupsOnUse={loadClientGroupsOnUse}
      />
      <UseOrSendEventOrderSheet
        mode="send"
        template={sending}
        clientGroups={warmClientGroups}
        open={!!sending}
        onOpenChange={(o) => { if (!o) setSending(null); }}
        loadClientGroupsOnUse={loadClientGroupsOnUse}
      />
      <LibraryDeleteConfirmDialog
        open={!!deleting}
        itemName={deleting?.name ?? ""}
        itemLabel="template"
        consequenceNote="Events already created from it are unaffected."
        pending={deletePending}
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
