"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";

import { updateReminderCadenceAction } from "@/app/(app)/settings/reminder-cadence-actions";
import { useSyncedState } from "@/lib/hooks/use-synced-state";
import {
  BEFORE_DUE_OFFSET_OPTIONS,
  type AfterDueCadenceLabel,
  type BeforeDueOffsetDays,
  type ReminderCadence,
} from "@/lib/notifications/reminder-cadence";

const AFTER_DUE_OPTIONS: { value: AfterDueCadenceLabel; label: string }[] = [
  { value: "daily", label: "Every day until resolved" },
  { value: "every_3_days", label: "Every 3 days until resolved" },
  { value: "weekly", label: "Every week until resolved" },
  { value: "none", label: "Don't send" },
];

const OFFSET_LABELS: Record<BeforeDueOffsetDays, string> = {
  [-21]: "3 weeks before",
  [-14]: "2 weeks before",
  [-7]: "1 week before",
  0: "On the due date",
};

function AfterDueField({
  label,
  description,
  value,
  onChange,
  disabled,
}: {
  label: string;
  description: string;
  value: AfterDueCadenceLabel;
  onChange: (v: AfterDueCadenceLabel) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-start justify-between gap-4 px-4 py-3.5 bg-card">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-heading">{label}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as AfterDueCadenceLabel)}
        className="shrink-0 max-w-[14rem] rounded-sm border border-border bg-background px-2.5 py-1.5 text-sm disabled:opacity-50"
      >
        {AFTER_DUE_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function BeforeDueMultiSelect({
  label,
  description,
  name,
  offsets,
  offsetLabels,
  onChange,
  disabled,
}: {
  label: string;
  description: string;
  name: string;
  offsets: number[];
  offsetLabels: Record<BeforeDueOffsetDays, string>;
  onChange: (next: number[]) => void;
  disabled?: boolean;
}) {
  // Local "Send" intent so timing checkboxes can appear before the first box
  // is checked. Don't-send remains mutually exclusive with any selection.
  const [sendIntent, setSendIntent] = React.useState(false);
  const sendEnabled = offsets.length > 0 || sendIntent;

  React.useEffect(() => {
    if (offsets.length > 0) setSendIntent(false);
  }, [offsets]);

  function setDontSend() {
    setSendIntent(false);
    if (offsets.length === 0) return;
    onChange([]);
  }

  function setSendReminders() {
    setSendIntent(true);
  }

  function toggleOffset(days: BeforeDueOffsetDays, checked: boolean) {
    const set = new Set(offsets);
    if (checked) set.add(days);
    else set.delete(days);
    const next = [...set].sort((a, b) => a - b);
    // Unchecking the last point is Don't send — never leave zero boxes selected
    // while Send reminders is on.
    if (next.length === 0) {
      setSendIntent(false);
      onChange([]);
      return;
    }
    setSendIntent(false);
    onChange(next);
  }

  return (
    <div className="px-4 py-3.5 bg-card space-y-3">
      <div>
        <p className="text-sm font-medium text-heading">{label}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>

      <fieldset disabled={disabled} className="space-y-2">
        <legend className="sr-only">{label} reminder mode</legend>
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="radio"
            name={name}
            className="mt-0.5"
            checked={!sendEnabled}
            onChange={setDontSend}
          />
          <span className="text-sm text-heading">Don&apos;t send reminders</span>
        </label>
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="radio"
            name={name}
            className="mt-0.5"
            checked={sendEnabled}
            onChange={setSendReminders}
          />
          <span className="text-sm text-heading">Send reminders</span>
        </label>

        {sendEnabled ? (
          <div className="ml-6 space-y-2 pt-1" role="group" aria-label={`${label} reminder points`}>
            {BEFORE_DUE_OFFSET_OPTIONS.map((days) => (
              <label key={days} className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={offsets.includes(days)}
                  onChange={(e) => toggleOffset(days, e.target.checked)}
                />
                <span className="text-sm text-heading">{offsetLabels[days]}</span>
              </label>
            ))}
          </div>
        ) : null}
      </fieldset>
    </div>
  );
}

/** Debounce before-due checkbox bursts so one save covers multi-toggles. */
const BEFORE_DUE_SAVE_DEBOUNCE_MS = 350;

export function ReminderCadenceSection({
  initialCadence,
}: {
  initialCadence: ReminderCadence;
}) {
  const [cadence, setCadence] = useSyncedState(initialCadence);
  const [saving, setSaving] = React.useState<keyof ReminderCadence | null>(null);
  const beforeDueTimers = React.useRef<Partial<Record<"paymentBeforeDueOffsets" | "contractBeforeDueOffsets", ReturnType<typeof setTimeout>>>>({});
  const beforeDueBaseline = React.useRef<Partial<Record<"paymentBeforeDueOffsets" | "contractBeforeDueOffsets", number[]>>>({});

  React.useEffect(() => {
    return () => {
      for (const timer of Object.values(beforeDueTimers.current)) {
        if (timer) clearTimeout(timer);
      }
    };
  }, []);

  async function persistChange<K extends keyof ReminderCadence>(
    key: K,
    value: ReminderCadence[K],
    rollback: ReminderCadence[K],
  ) {
    setSaving(key);
    try {
      const result = await updateReminderCadenceAction({ [key]: value } as Partial<ReminderCadence>);
      if (!result.ok) throw new Error("save failed");
      toast.success("Saved");
    } catch {
      setCadence((c) => ({ ...c, [key]: rollback }));
      toast.error("Could not save. Please try again.");
    } finally {
      setSaving(null);
    }
  }

  /** Selects (overdue cadence) — light write, save immediately. */
  function handleImmediateChange<K extends keyof ReminderCadence>(key: K, value: ReminderCadence[K]) {
    const prev = cadence[key];
    setCadence((c) => ({ ...c, [key]: value }));
    void persistChange(key, value, prev);
  }

  /**
   * Before-due checkboxes — optimistic local state immediately; debounce the
   * server write so flipping several boxes does not serialize slow reconciles.
   * Controls stay enabled while saving (do not lock the fieldset).
   */
  function handleBeforeDueChange(
    key: "paymentBeforeDueOffsets" | "contractBeforeDueOffsets",
    next: number[],
  ) {
    if (beforeDueBaseline.current[key] === undefined) {
      beforeDueBaseline.current[key] = cadence[key];
    }
    setCadence((c) => ({ ...c, [key]: next }));
    const existing = beforeDueTimers.current[key];
    if (existing) clearTimeout(existing);
    beforeDueTimers.current[key] = setTimeout(() => {
      const rollback = beforeDueBaseline.current[key] ?? [];
      delete beforeDueBaseline.current[key];
      delete beforeDueTimers.current[key];
      void persistChange(key, next, rollback);
    }, BEFORE_DUE_SAVE_DEBOUNCE_MS);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Hello to Cheers reminds clients about upcoming and overdue obligations, and stops once they
        are resolved. These options control how often reminders fire relative to each obligation
        due date — not relative to booking.
      </p>
      <p className="htc-surface-guidance-compact px-3 py-2 text-xs text-muted-foreground">
        Payment due dates themselves (At booking, days before the event, etc.) are set in the{" "}
        <Link href="/payments/new" className="htc-record-link font-medium">
          Payment Plan Builder
        </Link>
        . Reminder cadence never invents a booking date.
      </p>
      <div className="divide-y divide-border rounded-sm border border-border overflow-hidden">
        <BeforeDueMultiSelect
          label="Payments — before due"
          description="Reminders leading up to a payment's due date."
          name="payment-before-due-mode"
          offsets={cadence.paymentBeforeDueOffsets}
          offsetLabels={OFFSET_LABELS}
          onChange={(next) => handleBeforeDueChange("paymentBeforeDueOffsets", next)}
        />
        <AfterDueField
          label="Payments — overdue"
          description="Reminders after a payment's due date, until it's paid."
          value={cadence.paymentAfterDueCadence}
          onChange={(v) => handleImmediateChange("paymentAfterDueCadence", v)}
          disabled={saving === "paymentAfterDueCadence"}
        />
        <BeforeDueMultiSelect
          label="Contracts — awaiting signature"
          description="Reminders to sign before the contract expires."
          name="contract-before-due-mode"
          offsets={cadence.contractBeforeDueOffsets}
          offsetLabels={OFFSET_LABELS}
          onChange={(next) => handleBeforeDueChange("contractBeforeDueOffsets", next)}
        />
        <AfterDueField
          label="Tasks — overdue"
          description="Reminders about a client's own overdue task, until complete."
          value={cadence.taskAfterDueCadence}
          onChange={(v) => handleImmediateChange("taskAfterDueCadence", v)}
          disabled={saving === "taskAfterDueCadence"}
        />
        <label className="flex items-start justify-between gap-4 px-3 py-3">
          <span>
            <span className="block text-sm font-medium text-heading">Tour reminders</span>
            <span className="block text-xs text-muted-foreground">Day-before reminders to the venue and the prospect. Turning this off also cancels reminders already queued.</span>
          </span>
          <input
            type="checkbox"
            checked={cadence.tourRemindersEnabled}
            onChange={(e) => handleImmediateChange("tourRemindersEnabled", e.target.checked)}
          />
        </label>
      </div>
    </div>
  );
}
