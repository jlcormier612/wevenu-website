"use client";

import * as React from "react";

import { Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import {
  addTourAvailabilityExceptionAction,
  removeTourAvailabilityExceptionAction,
  replaceTourAvailabilityWindowsAction,
} from "@/app/(app)/settings/tour-actions";
import { LibrarySaveStatus } from "@/components/library/library-save-status";
import { LIBRARY_LABELS, librarySavedToastMessage, useLibraryUnsavedGuard } from "@/components/library/use-library-unsaved-guard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSyncedState } from "@/lib/hooks/use-synced-state";
import { DAYS_OF_WEEK } from "@/lib/venue/constants";
import {
  FLOATING_HOLIDAY_PRESETS,
  type FloatingHolidayPresetId,
  type FloatingHolidayRule,
} from "@/lib/calendar/floating-holiday";
import {
  formatTourBlockedDateSpan,
  tourBlockedRecurrenceLabel,
  type TourBlockedRecurrence,
} from "@/lib/tours/blocked-date-recurrence";
import type {
  TourAvailabilityException,
  TourAvailabilityWindow,
  TourAvailabilityWindowInput,
} from "@/lib/tours/types";

/** Monday-first for tour availability — a distinct concept from the
 * venue's own week_starts_on display setting, and Monday-first matches
 * how a coordinator naturally thinks about a weekly tour schedule. */
const MONDAY_FIRST_DAYS = [...DAYS_OF_WEEK.slice(1), DAYS_OF_WEEK[0]];

type EditableWindow = TourAvailabilityWindowInput & { key: string };

function toEditable(windows: TourAvailabilityWindow[]): EditableWindow[] {
  return windows.map((w) => ({ key: w.id, dayOfWeek: w.dayOfWeek, startTime: w.startTime, endTime: w.endTime }));
}

export function TourAvailabilityEditor({
  initialWindows,
  initialExceptions,
  loadError = null,
  onAvailabilityChanged,
}: {
  initialWindows: TourAvailabilityWindow[];
  initialExceptions: TourAvailabilityException[];
  /** When set, the editor must not present an empty schedule or allow Save. */
  loadError?: string | null;
  onAvailabilityChanged?: () => void;
}) {
  const editableFromServer = React.useMemo(() => toEditable(initialWindows), [initialWindows]);
  const [windows, setWindows] = useSyncedState(editableFromServer);
  const [savingWindows, startSaveWindows] = React.useTransition();
  const [windowsBaseline, setWindowsBaseline] = React.useState(() => JSON.stringify(editableFromServer));
  const [justSavedWindows, setJustSavedWindows] = React.useState(false);

  const [exceptions, setExceptions] = useSyncedState(initialExceptions);
  const [newException, setNewException] = React.useState<{
    startDate: string;
    endDate: string;
    label: string;
    recurrenceRule: TourBlockedRecurrence;
    floatingPreset: FloatingHolidayPresetId | "";
    floatingRule: FloatingHolidayRule | null;
  }>({
    startDate: "",
    endDate: "",
    label: "",
    recurrenceRule: "none",
    floatingPreset: "",
    floatingRule: null,
  });
  const [savingException, startSaveException] = React.useTransition();

  const windowsDirty = JSON.stringify(windows) !== windowsBaseline;
  useLibraryUnsavedGuard(windowsDirty);

  function windowsForDay(dayOfWeek: number): EditableWindow[] {
    return windows.filter((w) => w.dayOfWeek === dayOfWeek);
  }

  function toggleDay(dayOfWeek: number, enabled: boolean) {
    if (enabled) {
      setWindows((prev) => [...prev, { key: crypto.randomUUID(), dayOfWeek, startTime: "09:00", endTime: "17:00" }]);
    } else {
      setWindows((prev) => prev.filter((w) => w.dayOfWeek !== dayOfWeek));
    }
  }

  function addWindow(dayOfWeek: number) {
    setWindows((prev) => [...prev, { key: crypto.randomUUID(), dayOfWeek, startTime: "09:00", endTime: "17:00" }]);
  }

  function removeWindow(key: string) {
    setWindows((prev) => prev.filter((w) => w.key !== key));
  }

  function updateWindow(key: string, patch: Partial<TourAvailabilityWindowInput>) {
    setWindows((prev) => prev.map((w) => (w.key === key ? { ...w, ...patch } : w)));
  }

  function handleSaveWindows() {
    if (loadError) return;
    for (const w of windows) {
      if (w.endTime <= w.startTime) {
        toast.error("Each window's end time must be after its start time.");
        return;
      }
    }
    startSaveWindows(async () => {
      const result = await replaceTourAvailabilityWindowsAction(
        windows.map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime })),
      );
      if (result.ok) {
        setWindowsBaseline(JSON.stringify(windows));
        setJustSavedWindows(true);
        setTimeout(() => setJustSavedWindows(false), 2500);
        toast.success(librarySavedToastMessage());
        onAvailabilityChanged?.();
      } else {
        toast.error("Could not save weekly availability.");
      }
    });
  }

  function handleAddException() {
    if (loadError) return;
    if (newException.recurrenceRule === "annual_floating") {
      if (!newException.floatingRule) {
        toast.error("Choose a floating holiday.");
        return;
      }
    } else if (!newException.startDate) {
      toast.error("Choose a start date.");
      return;
    }
    const endDate = newException.endDate || newException.startDate;
    if (
      newException.recurrenceRule !== "annual_floating"
      && endDate < newException.startDate
    ) {
      toast.error("End date must be on or after the start date.");
      return;
    }
    startSaveException(async () => {
      const result = await addTourAvailabilityExceptionAction({
        startDate: newException.startDate || new Date().toISOString().slice(0, 10),
        endDate: newException.recurrenceRule === "annual_floating"
          ? (newException.startDate || new Date().toISOString().slice(0, 10))
          : endDate,
        label: newException.label,
        recurrenceRule: newException.recurrenceRule,
        floatingRule: newException.floatingRule,
      });
      if (result.ok) {
        toast.success(
          newException.recurrenceRule === "none"
            ? "Blocked date added."
            : "Recurring blocked date added.",
        );
        const persistedId = result.id;
        const startForList = newException.startDate || new Date().toISOString().slice(0, 10);
        setExceptions((prev) => [...prev, {
          id: persistedId,
          startDate: startForList,
          endDate: newException.recurrenceRule === "annual_floating" ? startForList : endDate,
          label: newException.label.trim() || null,
          recurrenceRule: newException.recurrenceRule,
          floatingRule: newException.floatingRule,
        }].sort((a, b) => a.startDate.localeCompare(b.startDate)));
        setNewException({
          startDate: "",
          endDate: "",
          label: "",
          recurrenceRule: "none",
          floatingPreset: "",
          floatingRule: null,
        });
        onAvailabilityChanged?.();
      } else {
        toast.error("Could not add blocked date.");
      }
    });
  }

  function handleRemoveException(id: string) {
    startSaveException(async () => {
      const result = await removeTourAvailabilityExceptionAction(id);
      if (result.ok) {
        toast.success("Blocked date removed.");
        setExceptions((prev) => prev.filter((e) => e.id !== id));
        onAvailabilityChanged?.();
      } else {
        toast.error("Could not remove blocked date.");
      }
    });
  }

  if (loadError) {
    return (
      <p className="text-sm text-destructive">
        Could not load tour availability. Refresh the page to try again.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      {/* Weekly recurring availability */}
      <div className="space-y-3" data-testid="weekly-tour-availability">
        <div>
          <h3 className="text-sm font-semibold text-heading">Weekly tour availability</h3>
          <p className="mt-1 text-xs text-muted-foreground">These hours are when clients can book, once online tour booking is on. Turning a day off here does not turn off the booking page. Add more than one window per day if you want a midday gap. Removing a window or turning a day off stays on this form until you click Save changes.</p>
        </div>
        <div className="space-y-2">
          {MONDAY_FIRST_DAYS.map((day) => {
            const dayWindows = windowsForDay(day.value);
            const enabled = dayWindows.length > 0;
            return (
              <div key={day.value} className="rounded-lg border border-border p-3">
                <div className="flex items-center gap-3">
                  <Switch checked={enabled} onCheckedChange={(v) => toggleDay(day.value, v)} aria-label={`${day.label} enabled`} />
                  <span className="w-24 text-sm font-medium text-heading">{day.label}</span>
                  {!enabled && <span className="text-sm text-muted-foreground">Closed</span>}
                </div>
                {enabled && (
                  <div className="mt-2 space-y-2 sm:pl-[52px]">
                    {dayWindows.map((w) => (
                      <div key={w.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <Input type="time" value={w.startTime} onChange={(e) => updateWindow(w.key, { startTime: e.target.value })} className="w-full sm:w-32" aria-label={`${day.label} window start`} />
                        <span className="text-sm text-muted-foreground">to</span>
                        <div className="flex items-center gap-2">
                        <Input type="time" value={w.endTime} onChange={(e) => updateWindow(w.key, { endTime: e.target.value })} className="w-full sm:w-32" aria-label={`${day.label} window end`} />
                        <button type="button" onClick={() => removeWindow(w.key)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive" aria-label="Remove window from this form — Save changes to apply" title="Removes this window from the form. Click Save changes to apply.">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                        </div>
                      </div>
                    ))}
                    <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => addWindow(day.value)}>
                      <Plus className="mr-1 h-3 w-3" /> Add another window
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 justify-end">
          <LibrarySaveStatus
            status={savingWindows ? "saving" : windowsDirty ? "dirty" : justSavedWindows ? "saved" : "idle"}
            model="explicit"
            className="mr-auto"
          />
          <Button type="button" size="sm" onClick={handleSaveWindows} disabled={savingWindows || !!loadError || !windowsDirty}>
            {savingWindows ? LIBRARY_LABELS.saving : LIBRARY_LABELS.saveChanges}
          </Button>
        </div>
      </div>

      {/* Exceptions */}
      <div className="space-y-3" data-testid="blocked-dates">
        <div>
          <h3 className="text-sm font-semibold text-heading">Blocked dates & exceptions</h3>
          <p className="mt-1 text-xs text-muted-foreground">Holidays, venue closures, or any date range tours shouldn&apos;t be offered — regardless of the weekly hours above. A one-time block can cover one day or a range. Every year repeats the same calendar dates. Floating holidays (Mother&apos;s Day, Thanksgiving) move each year. Removing a blocked date is saved immediately.</p>
        </div>
        {exceptions.length === 0 && (
          <p className="text-xs text-muted-foreground italic">No blocked dates yet.</p>
        )}
        {exceptions.length > 0 && (
          <div className="space-y-1.5">
            {exceptions.map((exc) => {
              const rule = exc.recurrenceRule ?? "none";
              const everyYear = tourBlockedRecurrenceLabel(rule);
              return (
                <div key={exc.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                  <div>
                    <p className="font-medium text-heading">
                      {formatTourBlockedDateSpan(
                        exc.startDate,
                        exc.endDate,
                        rule,
                        exc.floatingRule ?? null,
                      )}
                    </p>
                    {exc.label ? (
                      <p className="text-muted-foreground">{exc.label}</p>
                    ) : null}
                    {everyYear ? (
                      <p className="text-xs text-muted-foreground">{everyYear}</p>
                    ) : null}
                  </div>
                  <button type="button" onClick={() => handleRemoveException(exc.id)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive" aria-label="Remove blocked date now" title="Removes this blocked date immediately." disabled={savingException}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div className="space-y-3 rounded-lg border border-dashed border-border p-3">
          <fieldset className="space-y-1.5">
            <legend className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Repeats</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="blocked-date-repeats"
                checked={newException.recurrenceRule === "none"}
                onChange={() => setNewException((p) => ({
                  ...p,
                  recurrenceRule: "none",
                  floatingPreset: "",
                  floatingRule: null,
                }))}
              />
              Does not repeat
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="blocked-date-repeats"
                checked={newException.recurrenceRule === "annual"}
                onChange={() => setNewException((p) => ({
                  ...p,
                  recurrenceRule: "annual",
                  floatingPreset: "",
                  floatingRule: null,
                }))}
              />
              Every year (same date)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="blocked-date-repeats"
                checked={newException.recurrenceRule === "annual_floating"}
                onChange={() => setNewException((p) => ({
                  ...p,
                  recurrenceRule: "annual_floating",
                  floatingPreset: p.floatingPreset || "mothers_day_us",
                  floatingRule: p.floatingRule
                    ?? FLOATING_HOLIDAY_PRESETS.mothers_day_us.rule,
                  label: p.label || FLOATING_HOLIDAY_PRESETS.mothers_day_us.label,
                }))}
              />
              Every year (floating holiday)
            </label>
          </fieldset>
          {newException.recurrenceRule === "annual_floating" ? (
            <div className="space-y-1">
              <Label className="text-[10px] text-muted-foreground">Holiday</Label>
              <select
                className="flex h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"
                value={newException.floatingPreset}
                onChange={(e) => {
                  const id = e.target.value as FloatingHolidayPresetId | "";
                  if (!id) {
                    setNewException((p) => ({ ...p, floatingPreset: "", floatingRule: null }));
                    return;
                  }
                  const preset = FLOATING_HOLIDAY_PRESETS[id];
                  setNewException((p) => ({
                    ...p,
                    floatingPreset: id,
                    floatingRule: preset.rule,
                    label: p.label.trim() ? p.label : preset.label,
                  }));
                }}
              >
                {(Object.keys(FLOATING_HOLIDAY_PRESETS) as FloatingHolidayPresetId[]).map((id) => (
                  <option key={id} value={id}>{FLOATING_HOLIDAY_PRESETS[id].label}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label className="text-[10px] text-muted-foreground">Start date</Label>
                <Input type="date" value={newException.startDate} onChange={(e) => setNewException((p) => ({ ...p, startDate: e.target.value }))} className="w-40" />
              </div>
              <div className="space-y-1">
                <Label className="text-[10px] text-muted-foreground">End date <span className="font-normal">(optional)</span></Label>
                <Input type="date" value={newException.endDate} onChange={(e) => setNewException((p) => ({ ...p, endDate: e.target.value }))} className="w-40" />
              </div>
            </div>
          )}
          <div className="min-w-[160px] flex-1 space-y-1">
            <Label className="text-[10px] text-muted-foreground">Label <span className="font-normal">(optional)</span></Label>
            <Input value={newException.label} onChange={(e) => setNewException((p) => ({ ...p, label: e.target.value }))} placeholder="Christmas, Staff retreat…" />
          </div>
          <Button type="button" size="sm" onClick={handleAddException} disabled={savingException}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Add
          </Button>
        </div>
      </div>
    </div>
  );
}
