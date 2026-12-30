"use client";

import * as React from "react";

import { useRouter } from "next/navigation";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
} from "lucide-react";

import { createBlockAction, deleteBlockAction, getBlockAction, getScheduleRelationOptionAction, updateBlockAction } from "@/app/(app)/availability/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { BLOCK_REASONS, LEGACY_MANUAL_SCHEDULE_TYPE_LABELS, manualScheduleTypeLabel } from "@/lib/availability/constants";
import { isBookingPlaceholder } from "@/lib/availability/types";
import type { ManualScheduleType, RecurrenceEndMode, RecurrenceRule } from "@/lib/availability/types";
import {
  buildScheduleItemPickerGroups,
  flattenScheduleItemPickerOptions,
  parseScheduleItemPickerValue,
  scheduleItemPickerValue,
  type ScheduleItemPickerOption,
  type VenueScheduleItemType,
} from "@/lib/calendar/schedule-item-catalog";
import type { VenueEventTypeOption } from "@/lib/event-types/venue-options";
import { buildVenueEventTypeOptions } from "@/lib/event-types/venue-options";
import { toast } from "sonner";
import { describeRecurrence } from "@/lib/calendar/recurrence";
import { formScheduleItemTimes } from "@/lib/calendar/schedule-item-times";
import type { CalendarItem, ScheduleRelationOption } from "@/lib/calendar/types";
import {
  FilterBar,
  formatTime,
  ItemRow,
  MANUAL_TYPE_META,
  MonthYearPicker,
  resolveItemMeta,
} from "@/components/calendar/calendar-shared";
import { ScheduleItemDetailDialog } from "@/components/calendar/schedule-item-detail-dialog";
import { ScheduleRelationPicker } from "@/components/calendar/schedule-relation-picker";
import { useCalendarFilters } from "@/components/calendar/use-calendar-filters";
import { WeekView } from "@/components/calendar/week-view";
import { DayView } from "@/components/calendar/day-view";
import { AgendaView } from "@/components/calendar/agenda-view";
import {
  venueCalendarTaxonomyKey,
  venueCalendarTaxonomyLabel,
} from "@/lib/calendar/venue-calendar-scope";
import { shouldShowCalendarSpaceFilter } from "@/lib/venue-spaces/uses";

export { TYPE_META, formatTime, ItemRow, venueCalendarLegendEntries } from "@/components/calendar/calendar-shared";

/** Sentinel — no user-selected classification; save uses safe default `other`. */
const OPTIONAL_TYPE_NONE = "__none__";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January","February","March","April","May","June",
  "July","August","September","October","November","December",
];

// ---- View switcher (Calendar Integration Phase 3) ----------------------------
// Same underlying items, only the window/layout changes — switching views
// should feel like looking through a different window onto the same
// platform, never a different tool (closing instruction of Phase 3).

function ViewSwitcher({ current, onChange }: { current: "month" | "week" | "day" | "agenda"; onChange: (v: "month" | "week" | "day" | "agenda") => void }) {
  // Day = one calendar day. Agenda = upcoming list for the selected month.
  // Labels spell that out so the two list-like views are not confused.
  const views: { value: "month" | "week" | "day" | "agenda"; label: string; title: string }[] = [
    { value: "month", label: "Month", title: "Month grid" },
    { value: "week", label: "Week", title: "Seven-day week" },
    { value: "day", label: "Day", title: "One day" },
    { value: "agenda", label: "Month list", title: "Upcoming list for this month" },
  ];
  return (
    <div className="htc-calendar-view-switcher" role="group" aria-label="Calendar view">
      {views.map((v) => (
        <button
          key={v.value}
          type="button"
          title={v.title}
          aria-label={v.title}
          aria-pressed={current === v.value}
          data-cal-view={v.value}
          data-active={current === v.value ? "true" : "false"}
          onClick={() => onChange(v.value)}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

// Recurrence vocabulary. The four presets are the ones the form has always
// offered; "custom" is a UI mode, not a stored rule — what gets persisted is
// always a real frequency plus an interval.
const RECURRENCE_CUSTOM = "custom";
const RECURRENCE_PRESETS: Record<string, string> = {
  none: "Does not repeat",
  daily: "Every day",
  weekly: "Every week (same day)",
  monthly: "Every month (same date)",
  annual: "Every year (same date)",
  [RECURRENCE_CUSTOM]: "Custom…",
};
const RECURRENCE_UNITS: Record<string, string> = {
  daily: "days", weekly: "weeks", monthly: "months", annual: "years",
};
const RECURRENCE_END_MODES: Record<string, string> = {
  never: "Never", on_date: "On a date", after_count: "After a number of times",
};


// ---- Calendar grid ----------------------------------------------------------

function CalendarGrid({
  year,
  month,
  items,
  selectedDate,
  today,
  onSelectDate,
}: {
  year: number;
  month: number;
  items: CalendarItem[];
  selectedDate: string | null;
  today: string;
  onSelectDate: (date: string) => void;
}) {
  const firstDay = new Date(year, month - 1, 1).getDay(); // 0=Sun
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

  const byDate = React.useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items) {
      const existing = map.get(item.date) ?? [];
      map.set(item.date, [...existing, item]);
    }
    return map;
  }, [items]);

  const cells = Array.from({ length: totalCells }, (_, i) => {
    const dayNum = i - firstDay + 1;
    if (dayNum < 1 || dayNum > daysInMonth) return null;
    const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
    return { dayNum, dateStr, items: byDate.get(dateStr) ?? [] };
  });

  return (
    <div className="htc-calendar-month-grid select-none" data-cal-month-grid="">
      {/* Day-name header */}
      <div data-cal-weekday-row="">
        {DAY_NAMES.map((d) => (
          <div key={d} data-cal-weekday="">
            {d}
          </div>
        ))}
      </div>
      {/* Day cells — white working surfaces; --cal-* dots unchanged */}
      <div data-cal-day-grid="">
        {cells.map((cell, i) =>
          cell === null ? (
            <div key={i} data-cal-day-outside="" aria-hidden />
          ) : (
            <button
              key={cell.dateStr}
              type="button"
              data-cal-day-cell=""
              data-selected={cell.dateStr === selectedDate ? "true" : "false"}
              data-today={cell.dateStr === today ? "true" : "false"}
              onClick={() => onSelectDate(cell.dateStr === selectedDate ? "" : cell.dateStr)}
              className="focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
            >
              {/* Day number — botanical Today marker preserved when also selected */}
              <span
                data-cal-day-num=""
                data-today={cell.dateStr === today ? "true" : "false"}
              >
                {cell.dayNum}
              </span>
              {/* Item dots */}
              {cell.items.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-0.5">
                  {cell.items.slice(0, 4).map((item) => {
                    const meta = resolveItemMeta(item);
                    const tipParts = [
                      meta.label,
                      item.title,
                      item.time
                        ? (item.endTime ? `${item.time}–${item.endTime}` : item.time)
                        : null,
                      item.spaceName,
                    ].filter(Boolean);
                    return (
                      <span
                        key={item.id}
                        className="htc-calendar-dot"
                        style={{ backgroundColor: meta.dotColor }}
                        title={tipParts.join(" · ")}
                      />
                    );
                  })}
                  {cell.items.length > 4 && (
                    <span className="mt-0.5 text-[9px] leading-none text-muted-foreground" title={`${cell.items.length} scheduled items`}>
                      +{cell.items.length - 4}
                    </span>
                  )}
                  {cell.items[0]?.title ? (
                    <span className="mt-0.5 block truncate text-[9px] leading-tight text-heading" title={cell.items[0].title}>
                      {cell.items[0].title}
                    </span>
                  ) : null}
                </div>
              )}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

// ---- Day detail panel -------------------------------------------------------

function DayDetail({
  date, items, onDeleteBlock, onEditBlock, onViewBlock, deletingId, deletePending,
}: {
  date: string | null;
  items: CalendarItem[];
  onDeleteBlock: (blockId: string) => void;
  onEditBlock?: (blockId: string) => void;
  onViewBlock?: (blockId: string) => void;
  deletingId: string | null;
  deletePending: boolean;
}) {
  if (!date) {
    return (
      <div data-cal-schedule-empty="" className="flex flex-col items-center justify-center gap-2 py-8">
        <CalendarDays className="h-7 w-7 text-muted-foreground" />
        <p>Select a day to see what&apos;s scheduled.</p>
      </div>
    );
  }

  const dateItems = items.filter((i) => i.date === date);
  const [y, m, d] = date.split("-").map(Number);
  const label = new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric",
  });

  return (
    <div className="space-y-3">
      <p className="font-heading text-base font-medium text-heading">{label}</p>
      {dateItems.length === 0 ? (
        <div data-cal-schedule-empty="">
          <p>
            Nothing scheduled for this day. Add a schedule item, or book a tour from Tours.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {dateItems.map((item) => (
            <ItemRow
              key={item.id} item={item} onDeleteBlock={onDeleteBlock} onEditBlock={onEditBlock}
              onViewBlock={onViewBlock}
              deleting={deletePending && deletingId === item.rawId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// Phase 11C — duplicate taxonomy legend removed; FilterBar chips are the
// interactive source of Event/Tour/Appointment/Hold/Blocked Time colors.

// ---- Main CalendarView ------------------------------------------------------

export type CalendarViewHandle = {
  toggleScheduleForm: () => void;
};

export const CalendarView = React.forwardRef<CalendarViewHandle, {
  view?: "month" | "week" | "day" | "agenda";
  year: number;
  month: number;
  weekStart?: string;
  dayDate?: string;
  items: CalendarItem[];
  today: string;
  /** Enabled venue catalog rows for the Schedule Item type picker (2A.2.2). */
  scheduleCatalog?: VenueScheduleItemType[];
  /**
   * Accepted inquiry event types for Hold (booking placeholder) forms.
   * Holds convert to New Lead — same accepted set as Add New Lead.
   */
  bookingEventTypeOptions?: VenueEventTypeOption[];
  /** multi = show calendar-by-space filter; single = hide (venue setup choice). */
  spaceOperatingMode?: "single" | "multi";
  /** Configured physical spaces — filter lists these, not only spaces with items this month. */
  venueSpaces?: Array<{ id: string; name: string; isActive?: boolean }>;
  /** When true, toolbar omits Add Schedule Item (header owns the primary CTA). */
  hideToolbarCreate?: boolean;
}>(function CalendarView({
  view = "month",
  year,
  month,
  weekStart,
  dayDate,
  items,
  today,
  scheduleCatalog = [],
  bookingEventTypeOptions = [],
  spaceOperatingMode = "single",
  venueSpaces = [],
  hideToolbarCreate = false,
}, ref) {
  const router = useRouter();
  const activeSpaceCount = venueSpaces.filter((s) => s.isActive !== false).length;
  const showSpaceFilter = shouldShowCalendarSpaceFilter(spaceOperatingMode, activeSpaceCount);
  const { filters, setFilters, filteredItems, presentTypes, staffOptions, spaceOptions } = useCalendarFilters(
    items,
    undefined,
    { showSpaceFilter, venueSpaces },
  );
  const tastingEnabled = scheduleCatalog.some(
    (r) => r.source === "builtin" && r.builtinKey === "tasting" && r.enabled && !r.archivedAt,
  );
  const displayItems = filteredItems;
  const pickerGroups = React.useMemo(
    () => buildScheduleItemPickerGroups(scheduleCatalog),
    [scheduleCatalog],
  );
  const creatableOptions = React.useMemo(
    () => flattenScheduleItemPickerOptions(pickerGroups),
    [pickerGroups],
  );
  const defaultOtherOption = React.useMemo(
    () => creatableOptions.find((o) => o.type === "other") ?? null,
    [creatableOptions],
  );
  const [selectedDate, setSelectedDate] = React.useState<string>(today);
  // Keep the Schedule detail panel coherent with the month being viewed —
  // navigating away from a month must not leave a stale day from another month.
  React.useEffect(() => {
    if (view !== "month") return;
    const prefix = `${year}-${String(month).padStart(2, "0")}`;
    setSelectedDate((prev) => {
      if (prev.startsWith(prefix)) return prev;
      return today.startsWith(prefix) ? today : `${prefix}-01`;
    });
  }, [view, year, month, today]);
  const [showBlockForm, setShowBlockForm] = React.useState(false);
  const [blockTitle, setBlockTitle] = React.useState("");
  // Optional classification — empty sentinel means save as safe default `other`.
  const [blockPickerValue, setBlockPickerValue] = React.useState<string>(OPTIONAL_TYPE_NONE);
  const [blockType, setBlockType] = React.useState<ManualScheduleType>("other");
  const [blockScheduleItemTypeId, setBlockScheduleItemTypeId] = React.useState<string | null>(null);
  const [blockReason, setBlockReason] = React.useState<string>("other");
  const [blockStart, setBlockStart] = React.useState(today);
  const [blockEnd, setBlockEnd] = React.useState(today);
  const [blockIsAllDay, setBlockIsAllDay] = React.useState(false);
  // Empty until the coordinator types clock times — do not invent 09:00–17:00.
  const [blockStartTime, setBlockStartTime] = React.useState("");
  const [blockEndTime, setBlockEndTime] = React.useState("");
  // Recurrence is now frequency + interval + one end condition, rather than a
  // fixed four-item list. The simple presets still map onto interval 1, so
  // "Every week" is unchanged for anyone who never opens Custom.
  const [blockRecurrence, setBlockRecurrence] = React.useState<RecurrenceRule>("none");
  const [blockRecurrenceCustom, setBlockRecurrenceCustom] = React.useState(false);
  const [blockRecurrenceInterval, setBlockRecurrenceInterval] = React.useState("1");
  const [blockRecurrenceEndMode, setBlockRecurrenceEndMode] = React.useState<RecurrenceEndMode>("never");
  const [blockRecurrenceEnd, setBlockRecurrenceEnd] = React.useState("");
  const [blockRecurrenceCount, setBlockRecurrenceCount] = React.useState("10");
  // "Related to" — one searchable picker over both Leads and Clients
  // (Calendar Related-To Search Scalability). Holds the full selected
  // option (not just its id) so the field can display its name/subtitle
  // without a second lookup; blockPayload() below reads .kind/.id off it.
  const [blockRelatedTo, setBlockRelatedTo] = React.useState<ScheduleRelationOption | null>(null);
  const [blockNotes, setBlockNotes] = React.useState("");
  // Set while editing an existing item; null while creating a new one.
  const [editingBlockId, setEditingBlockId] = React.useState<string | null>(null);
  const [loadingBlock, setLoadingBlock] = React.useState(false);
  // Calendar Booking Placeholder — only read/sent when blockType is a
  // Bookings type (isBookingPlaceholder); every other Schedule Item leaves
  // these untouched and unsent.
  const defaultHoldEventType = bookingEventTypeOptions[0]?.value ?? "wedding";
  const [blockEventType, setBlockEventType] = React.useState(defaultHoldEventType);
  const [blockClientName, setBlockClientName] = React.useState("");
  const [blockGuestCount, setBlockGuestCount] = React.useState("");
  const [blockEstimatedRevenue, setBlockEstimatedRevenue] = React.useState("");
  const [blockPending, startBlock] = React.useTransition();
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [deletePending, startDelete] = React.useTransition();
  const [viewingBlockId, setViewingBlockId] = React.useState<string | null>(null);
  const formRef = React.useRef<HTMLDivElement>(null);

  const holdEventTypeOptions = React.useMemo(
    () =>
      buildVenueEventTypeOptions({
        acceptedRaw: bookingEventTypeOptions.map((o) => o.value),
        currentValue: editingBlockId ? blockEventType : null,
      }),
    [bookingEventTypeOptions, editingBlockId, blockEventType],
  );

  const selectedHoldEventType = holdEventTypeOptions.find((o) => o.value === blockEventType);
  const holdEventTypeHint = selectedHoldEventType?.isLegacyCurrent
    ? selectedHoldEventType.description
    : undefined;

  function defaultFormDate() {
    if (view === "day") return dayDate || today;
    if (selectedDate) return selectedDate;
    return today;
  }

  function applySafeDefaultType() {
    if (defaultOtherOption) {
      setBlockPickerValue(OPTIONAL_TYPE_NONE);
      setBlockType(defaultOtherOption.type);
      setBlockScheduleItemTypeId(defaultOtherOption.scheduleItemTypeId);
      return;
    }
    setBlockPickerValue(OPTIONAL_TYPE_NONE);
    setBlockType("other");
    setBlockScheduleItemTypeId(null);
  }

  function applyPickerSelection(value: string) {
    if (value === OPTIONAL_TYPE_NONE) {
      applySafeDefaultType();
      return;
    }
    const fromList = creatableOptions.find((o) => o.value === value);
    if (fromList) {
      setBlockPickerValue(fromList.value);
      setBlockType(fromList.type);
      setBlockScheduleItemTypeId(fromList.scheduleItemTypeId);
      return;
    }
    const parsed = parseScheduleItemPickerValue(value);
    if (!parsed) return;
    setBlockPickerValue(value);
    setBlockType(parsed.type);
    setBlockScheduleItemTypeId(parsed.scheduleItemTypeId);
  }

  function currentTypeDisplayLabel(): string {
    if (LEGACY_MANUAL_SCHEDULE_TYPE_LABELS[blockType]) {
      return LEGACY_MANUAL_SCHEDULE_TYPE_LABELS[blockType]!;
    }
    const fromCatalog = scheduleCatalog.find((r) =>
      blockType === "custom"
        ? r.id === blockScheduleItemTypeId
        : r.source === "builtin" && r.builtinKey === blockType,
    );
    return fromCatalog?.label ?? manualScheduleTypeLabel(blockType);
  }

  function resetBlockForm() {
    const date = defaultFormDate();
    setBlockTitle("");
    applySafeDefaultType();
    setBlockReason("other"); setBlockStart(date); setBlockEnd(date);
    setBlockIsAllDay(false); setBlockStartTime(""); setBlockEndTime("");
    setBlockRecurrence("none"); setBlockRecurrenceCustom(false); setBlockRecurrenceInterval("1");
    setBlockRecurrenceEndMode("never"); setBlockRecurrenceEnd(""); setBlockRecurrenceCount("10");
    setBlockRelatedTo(null);
    setBlockNotes("");
    setBlockEventType(defaultHoldEventType); setBlockClientName(""); setBlockGuestCount(""); setBlockEstimatedRevenue("");
    setEditingBlockId(null);
  }

  const showBlockFormRef = React.useRef(showBlockForm);
  showBlockFormRef.current = showBlockForm;
  React.useImperativeHandle(ref, () => ({
    toggleScheduleForm: () => {
      if (showBlockFormRef.current) {
        setShowBlockForm(false);
        resetBlockForm();
      } else {
        resetBlockForm();
        setShowBlockForm(true);
      }
    },
  }));

  /** The recurrence half of the payload, shared by create and update. */
  function recurrencePayload() {
    const repeats = blockRecurrence !== "none";
    const endsOn = repeats && blockRecurrenceEndMode === "on_date" && blockRecurrenceEnd ? blockRecurrenceEnd : null;
    const count = repeats && blockRecurrenceEndMode === "after_count" && blockRecurrenceCount
      ? Math.max(1, parseInt(blockRecurrenceCount, 10) || 1)
      : null;
    return {
      recurrenceRule: blockRecurrence,
      recurrenceEndsOn: endsOn,
      recurrenceCount: endsOn ? null : count,
      recurrenceInterval: repeats ? Math.max(1, parseInt(blockRecurrenceInterval, 10) || 1) : 1,
    };
  }

  function resolvedTypeForSave(): {
    type: ManualScheduleType;
    scheduleItemTypeId: string | null;
  } {
    if (blockPickerValue === OPTIONAL_TYPE_NONE || !blockPickerValue) {
      return {
        type: "other",
        scheduleItemTypeId: defaultOtherOption?.scheduleItemTypeId ?? null,
      };
    }
    if (blockType === "custom") {
      return { type: "custom", scheduleItemTypeId: blockScheduleItemTypeId };
    }
    const fromList = creatableOptions.find((o) => o.value === blockPickerValue);
    return {
      type: blockType,
      scheduleItemTypeId: fromList?.scheduleItemTypeId ?? blockScheduleItemTypeId,
    };
  }

  function blockPayload() {
    const resolved = resolvedTypeForSave();
    return {
      title: blockTitle.trim(),
      type: resolved.type,
      scheduleItemTypeId: resolved.scheduleItemTypeId,
      reason: resolved.type === "blocked_time" ? (blockReason as import("@/lib/availability/types").BlockReason) : null,
      startDate: blockStart,
      endDate: blockEnd || blockStart,
      isAllDay: blockIsAllDay,
      startTime: blockIsAllDay ? "" : blockStartTime,
      endTime: blockIsAllDay ? "" : blockEndTime,
      notes: blockNotes,
      ...recurrencePayload(),
      leadId: blockRelatedTo?.kind === "lead" ? blockRelatedTo.id : null,
      clientId: blockRelatedTo?.kind === "client" ? blockRelatedTo.id : null,
      eventType: blockEventType,
      clientName: blockClientName,
      guestCount: blockGuestCount,
      estimatedRevenue: blockEstimatedRevenue,
    };
  }

  const currentPickerCreatable = blockPickerValue === OPTIONAL_TYPE_NONE
    || creatableOptions.some((o) => o.value === blockPickerValue);
  const editOnlyCurrentType = Boolean(editingBlockId && !currentPickerCreatable);

  function handleDeleteBlock(blockId: string) {
    setDeletingId(blockId);
    startDelete(async () => {
      const result = await deleteBlockAction(blockId);
      if (result.ok) {
        toast.success("Schedule item removed.");
        router.refresh();
      } else {
        toast.error("Could not remove schedule item.");
      }
      setDeletingId(null);
    });
  }

  /** Read-only details — never opens the Schedule Item form. */
  function handleViewBlock(blockId: string) {
    setViewingBlockId(blockId);
  }

  /** Opens the form pre-filled from an existing item. */
  function handleEditBlock(blockId: string) {
    setViewingBlockId(null);
    setLoadingBlock(true);
    setShowBlockForm(true);
    setEditingBlockId(blockId);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    void (async () => {
      const block = await getBlockAction(blockId);
      setLoadingBlock(false);
      if (!block) {
        toast.error("Could not load that schedule item.");
        setShowBlockForm(false);
        setEditingBlockId(null);
        return;
      }
      setBlockTitle(block.title);
      const pickerValue = scheduleItemPickerValue({
        type: block.type,
        scheduleItemTypeId: block.scheduleItemTypeId,
      });
      setBlockPickerValue(pickerValue);
      setBlockType(block.type);
      setBlockScheduleItemTypeId(block.scheduleItemTypeId);
      setBlockReason(block.reason ?? "other");
      setBlockStart(block.startDate);
      setBlockEnd(block.endDate);
      setBlockIsAllDay(block.isAllDay);
      const times = formScheduleItemTimes(block.isAllDay, block.startTime, block.endTime);
      setBlockStartTime(times.startTime);
      setBlockEndTime(times.endTime);
      setBlockRecurrence(block.recurrenceRule);
      setBlockRecurrenceInterval(String(block.recurrenceInterval || 1));
      // Anything that isn't a plain every-one series opens with Custom already
      // expanded — otherwise editing a "every 2 weeks" item would show it as
      // "Every week" and quietly rewrite the interval on save.
      setBlockRecurrenceCustom(
        block.recurrenceRule !== "none" && (block.recurrenceInterval > 1 || block.recurrenceCount != null),
      );
      setBlockRecurrenceEndMode(
        block.recurrenceEndsOn ? "on_date" : block.recurrenceCount != null ? "after_count" : "never",
      );
      setBlockRecurrenceEnd(block.recurrenceEndsOn ?? "");
      setBlockRecurrenceCount(String(block.recurrenceCount ?? 10));
      // Pre-populate "Related to" with full display context (name + subtitle)
      // rather than just the bare id — the picker no longer preloads every
      // Lead/Client, so this one relationship is resolved on its own.
      if (block.leadId) {
        setBlockRelatedTo(await getScheduleRelationOptionAction("lead", block.leadId));
      } else if (block.clientId) {
        setBlockRelatedTo(await getScheduleRelationOptionAction("client", block.clientId));
      } else {
        setBlockRelatedTo(null);
      }
      setBlockNotes(block.notes ?? "");
      setBlockEventType(block.eventType ?? defaultHoldEventType);
      setBlockClientName(block.clientName ?? "");
      setBlockGuestCount(block.guestCount != null ? String(block.guestCount) : "");
      setBlockEstimatedRevenue(block.estimatedRevenue != null ? String(block.estimatedRevenue) : "");
    })();
  }

  function handleSaveBlock() {
    if (!blockTitle.trim() || !blockStart) return;
    if (!blockIsAllDay && (!blockStartTime || !blockEndTime)) return;
    startBlock(async () => {
      const payload = blockPayload();
      const result = editingBlockId
        ? await updateBlockAction(editingBlockId, payload)
        : await createBlockAction(payload);
      if (result.ok) {
        toast.success(
          editingBlockId ? "Schedule item updated."
            : isBookingPlaceholder(blockType) ? "Hold placed."
            : "Schedule item added.",
        );
        setShowBlockForm(false);
        resetBlockForm();
        router.refresh();
      } else {
        const fallback = editingBlockId ? "Could not update schedule item." : "Could not add schedule item.";
        toast.error("message" in result && result.message ? result.message : fallback);
      }
    });
  }

  function toIsoLocal(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function navigate(delta: number) {
    let newMonth = month + delta;
    let newYear = year;
    if (newMonth > 12) { newMonth = 1; newYear++; }
    if (newMonth < 1)  { newMonth = 12; newYear--; }
    if (view === "agenda") {
      router.push(`/calendar?view=agenda&year=${newYear}&month=${newMonth}`);
      return;
    }
    router.push(`/calendar?year=${newYear}&month=${newMonth}`);
  }

  function navigateWeek(deltaWeeks: number) {
    const startIso = weekStart || today;
    const [wy, wm, wd] = startIso.split("-").map(Number);
    const d = new Date(wy, wm - 1, wd);
    d.setDate(d.getDate() + deltaWeeks * 7);
    router.push(`/calendar?view=week&weekStart=${toIsoLocal(d)}`);
  }

  function navigateDay(deltaDays: number) {
    const startIso = dayDate || today;
    const [dy, dm, dd] = startIso.split("-").map(Number);
    const d = new Date(dy, dm - 1, dd);
    d.setDate(d.getDate() + deltaDays);
    router.push(`/calendar?view=day&date=${toIsoLocal(d)}`);
  }

  // `today` is the venue's own calendar day (resolved server-side), so this
  // stays correct for a venue whose date differs from the browser's.
  const [todayYear, todayMonth] = today.split("-").map(Number);
  const isCurrentMonth = year === todayYear && month === todayMonth;

  const weekStartIso = weekStart || today;
  const [weekY, weekM, weekD] = weekStartIso.split("-").map(Number);
  const weekStartDate = new Date(weekY, weekM - 1, weekD);
  const weekEndDate = new Date(weekY, weekM - 1, weekD + 6);
  const weekRangeLabel = `${weekStartDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${weekEndDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
  const isCurrentWeek = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekY, weekM - 1, weekD + i);
    return toIsoLocal(d) === today;
  }).some(Boolean);

  const dayIso = dayDate || today;
  const [dayY, dayM, dayD] = dayIso.split("-").map(Number);
  const dayLabel = new Date(dayY, dayM - 1, dayD).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric",
  });
  const isCurrentDay = dayIso === today;
  const isCurrentAgendaWindow = year === todayYear && month === todayMonth;

  const recurrenceSummary = describeRecurrence({
    rule: blockRecurrence,
    interval: Math.max(1, parseInt(blockRecurrenceInterval, 10) || 1),
    endsOn: blockRecurrenceEndMode === "on_date" ? (blockRecurrenceEnd || null) : null,
    count: blockRecurrenceEndMode === "after_count" ? (parseInt(blockRecurrenceCount, 10) || null) : null,
  });

  function switchView(next: "month" | "week" | "day" | "agenda") {
    if (next === "week") router.push(`/calendar?view=week&weekStart=${selectedDate || today}`);
    else if (next === "day") router.push(`/calendar?view=day&date=${selectedDate || today}`);
    else if (next === "agenda") router.push(`/calendar?view=agenda&year=${year}&month=${month}`);
    else router.push(`/calendar?year=${year}&month=${month}`);
  }

  // ---- Keyboard navigation (Calendar Integration Phase 4) --------------------
  // Plain document-level onKeyDown, same idiom as the app's only other
  // keyboard-nav precedent (components/shell/command-palette.tsx) — no new
  // hotkey library. Ignored while typing in any input/select/textarea, or
  // with a modifier held (so browser/OS shortcuts like Cmd+Left aren't
  // hijacked).
  React.useEffect(() => {
    function isTypingContext(target: EventTarget | null): boolean {
      const el = target as HTMLElement | null;
      if (!el) return false;
      return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
    }
    function toIso(d: Date): string {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    function onKeyDown(e: KeyboardEvent) {
      if (isTypingContext(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const delta = e.key === "ArrowLeft" ? -1 : 1;
        if (view === "month") { navigate(delta); return; }
        if (view === "week" && weekStart) {
          const [wy, wm, wd] = weekStart.split("-").map(Number);
          const d = new Date(wy, wm - 1, wd);
          d.setDate(d.getDate() + delta * 7);
          router.push(`/calendar?view=week&weekStart=${toIso(d)}`);
          return;
        }
        if (view === "day" && dayDate) {
          const [dy, dm, dd] = dayDate.split("-").map(Number);
          const d = new Date(dy, dm - 1, dd);
          d.setDate(d.getDate() + delta);
          router.push(`/calendar?view=day&date=${toIso(d)}`);
          return;
        }
        if (view === "agenda") {
          let newMonth = month + delta, newYear = year;
          if (newMonth > 12) { newMonth = 1; newYear++; }
          if (newMonth < 1)  { newMonth = 12; newYear--; }
          router.push(`/calendar?view=agenda&year=${newYear}&month=${newMonth}`);
        }
      } else if (e.key.toLowerCase() === "t") {
        const [ty, tm] = today.split("-").map(Number);
        if (view === "week") router.push(`/calendar?view=week&weekStart=${today}`);
        else if (view === "day") router.push(`/calendar?view=day&date=${today}`);
        else if (view === "agenda") router.push(`/calendar?view=agenda&year=${ty}&month=${tm}`);
        else router.push(`/calendar?year=${ty}&month=${tm}`);
      } else if (["1", "2", "3", "4"].includes(e.key)) {
        const map = { "1": "month", "2": "week", "3": "day", "4": "agenda" } as const;
        switchView(map[e.key as "1" | "2" | "3" | "4"]);
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, year, month, weekStart, dayDate, today]);

  return (
    <div className="space-y-5">
      {/* Phase 11C — linen toolbar: view switcher (+ Month date nav on same shell). */}
      <div className="htc-calendar-toolbar" data-cal-toolbar="">
        <div className="htc-calendar-toolbar-row" data-cal-toolbar-row="views">
          <ViewSwitcher current={view} onChange={switchView} />
          {!hideToolbarCreate && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (showBlockForm) { setShowBlockForm(false); resetBlockForm(); }
                else { resetBlockForm(); setShowBlockForm(true); }
              }}
            >
              <Plus className="mr-1 h-3.5 w-3.5" /> Add Schedule Item
            </Button>
          )}
        </div>
        {/* Shared date navigation for all views — one linen toolbar with view switcher. */}
        <div
          className="htc-calendar-toolbar-row htc-calendar-month-nav"
          data-cal-toolbar-row="date"
          data-cal-day-nav={view === "day" ? "" : undefined}
        >
          {view === "week" ? (
            <>
              <div className="htc-calendar-month-nav-group">
                <Button type="button" variant="ghost" size="icon" onClick={() => navigateWeek(-1)} aria-label="Previous week">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <h2 className="min-w-0 px-1 text-center font-heading text-base font-medium text-heading sm:min-w-[220px] sm:text-lg">
                  {weekRangeLabel}
                </h2>
                <Button type="button" variant="ghost" size="icon" onClick={() => navigateWeek(1)} aria-label="Next week">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              {!isCurrentWeek && (
                <Button type="button" variant="outline" size="sm" onClick={() => router.push(`/calendar?view=week&weekStart=${today}`)}>
                  Today
                </Button>
              )}
            </>
          ) : view === "day" ? (
            <>
              <div className="htc-calendar-month-nav-group">
                <Button type="button" variant="ghost" size="icon" onClick={() => navigateDay(-1)} aria-label="Previous day">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <h2 className="min-w-0 px-1 text-center font-heading text-base font-medium text-heading sm:min-w-[260px] sm:text-lg">
                  {dayLabel}
                </h2>
                <Button type="button" variant="ghost" size="icon" onClick={() => navigateDay(1)} aria-label="Next day">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              {!isCurrentDay && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-cal-day-today=""
                  onClick={() => router.push(`/calendar?view=day&date=${today}`)}
                >
                  Today
                </Button>
              )}
            </>
          ) : view === "agenda" ? (
            <>
              <div className="htc-calendar-month-nav-group">
                <Button type="button" variant="ghost" size="icon" onClick={() => navigate(-1)} aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <MonthYearPicker
                  year={year}
                  month={month}
                  onChange={(y, m) => router.push(`/calendar?view=agenda&year=${y}&month=${m}`)}
                />
                <Button type="button" variant="ghost" size="icon" onClick={() => navigate(1)} aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              {!isCurrentAgendaWindow && (
                <Button type="button" variant="outline" size="sm" onClick={() => router.push(`/calendar?view=agenda&year=${todayYear}&month=${todayMonth}`)}>
                  Today
                </Button>
              )}
            </>
          ) : (
            <>
              <div className="htc-calendar-month-nav-group">
                <Button type="button" variant="ghost" size="icon" onClick={() => navigate(-1)} aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <MonthYearPicker
                  year={year}
                  month={month}
                  onChange={(y, m) => router.push(`/calendar?year=${y}&month=${m}`)}
                />
                <Button type="button" variant="ghost" size="icon" onClick={() => navigate(1)} aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              {!isCurrentMonth && (
                <Button type="button" variant="outline" size="sm"
                  onClick={() => router.push(`/calendar?year=${todayYear}&month=${todayMonth}`)}>
                  Today
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Add/Edit Schedule Item — lives above every view so Edit from Week/
          Day/Agenda can open it without bouncing the coordinator back to
          Month. Manual items used to be create-or-delete only. */}
      {showBlockForm && (
        <div ref={formRef} className="rounded-sm border border-border bg-muted/20 p-4 space-y-3">
          <p className="text-sm font-medium text-heading">
            {editingBlockId ? "Edit Schedule Item" : "Add Schedule Item"}
          </p>
          {loadingBlock && <p className="text-xs text-muted-foreground">Loading…</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Title *</Label>
              <Input value={blockTitle} onChange={(e) => setBlockTitle(e.target.value)}
                placeholder={isBookingPlaceholder(blockType) ? "e.g. Smith Wedding" : "e.g. Meeting with the Smith family"} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">
                Type <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Select
                value={blockPickerValue}
                onValueChange={(v) => applyPickerSelection(v)}
                items={[
                  { value: OPTIONAL_TYPE_NONE, label: "No classification" },
                  ...creatableOptions.map((o) => ({ value: o.value, label: o.label })),
                  ...(editOnlyCurrentType
                    ? [{
                        value: blockPickerValue,
                        label: currentTypeDisplayLabel(),
                      }]
                    : []),
                ]}
              >
                <SelectTrigger>
                  <span className="flex items-center gap-1.5">
                    {blockPickerValue !== OPTIONAL_TYPE_NONE && (
                      <span className="h-4 w-4 rounded-full shrink-0" style={{ backgroundColor: MANUAL_TYPE_META[blockType].dotColor }} />
                    )}
                    <SelectValue placeholder="No classification" />
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={OPTIONAL_TYPE_NONE}>No classification</SelectItem>
                  {pickerGroups.map((group) => (
                    <React.Fragment key={group.label}>
                      <div className="px-2 pt-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground first:pt-1.5">
                        {group.label}
                      </div>
                      {group.options.map((t: ScheduleItemPickerOption) => (
                        <SelectItem key={t.value} value={t.value}>
                          <span className="flex items-center gap-1.5">
                            <span className="h-4 w-4 rounded-full shrink-0" style={{ backgroundColor: MANUAL_TYPE_META[t.metaType].dotColor }} />
                            {t.label}
                          </span>
                        </SelectItem>
                      ))}
                    </React.Fragment>
                  ))}
                  {editOnlyCurrentType && (
                    <>
                      <div className="px-2 pt-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                        Current type
                      </div>
                      <SelectItem value={blockPickerValue}>
                        <span className="flex items-center gap-1.5">
                          <span className="h-4 w-4 rounded-full shrink-0" style={{ backgroundColor: MANUAL_TYPE_META[blockType].dotColor }} />
                          {currentTypeDisplayLabel()}
                        </span>
                      </SelectItem>
                    </>
                  )}
                </SelectContent>
              </Select>
              {editOnlyCurrentType && (
                <p className="text-[11px] text-muted-foreground">
                  This type is no longer offered for new items. You can keep it, or change it to another type.
                </p>
              )}
            </div>
            {blockType === "blocked_time" && blockPickerValue !== OPTIONAL_TYPE_NONE && (
              <div className="space-y-1.5">
                <Label className="text-xs">Reason</Label>
                <Select value={blockReason} onValueChange={setBlockReason} items={BLOCK_REASONS}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{BLOCK_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {isBookingPlaceholder(blockType) && blockPickerValue !== OPTIONAL_TYPE_NONE && (
              <div className="space-y-1.5">
                <Label className="text-xs">Event type</Label>
                <Select value={blockEventType} onValueChange={setBlockEventType} items={holdEventTypeOptions}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{holdEventTypeOptions.map((e) => <SelectItem key={e.value} value={e.value}>{e.label}</SelectItem>)}</SelectContent>
                </Select>
                {holdEventTypeHint ? (
                  <p className="text-[11px] text-muted-foreground">{holdEventTypeHint}</p>
                ) : null}
              </div>
            )}
            {/* Own full-width row so Start/End sit together beneath Type (not beside it). */}
            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Start date *</Label>
                <Input
                  type="date"
                  value={blockStart}
                  onChange={(e) => {
                    const next = e.target.value;
                    setBlockStart(next);
                    // Keep a multi-day span coherent — never leave end before start.
                    if (!blockEnd || blockEnd < next) setBlockEnd(next);
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">End date</Label>
                <Input type="date" value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)} min={blockStart} />
              </div>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={blockIsAllDay}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setBlockIsAllDay(next);
                    // All-day rows store null times — clear the inputs so a later
                    // uncheck cannot resurrect fabricated placeholders.
                    if (next) {
                      setBlockStartTime("");
                      setBlockEndTime("");
                    }
                  }}
                  className="h-4 w-4 rounded border-border"
                />
                <span className="text-xs text-foreground">All day</span>
              </label>
            </div>
            {!blockIsAllDay && (
              <>
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="schedule-start-time">Start time *</Label>
                  <Input
                    id="schedule-start-time"
                    type="time"
                    required
                    value={blockStartTime}
                    onChange={(e) => setBlockStartTime(e.target.value)}
                    className="min-w-[9rem]"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs" htmlFor="schedule-end-time">End time *</Label>
                  <Input
                    id="schedule-end-time"
                    type="time"
                    required
                    value={blockEndTime}
                    onChange={(e) => setBlockEndTime(e.target.value)}
                    className="min-w-[9rem]"
                  />
                </div>
              </>
            )}
            {/* "Related to" — one picker spanning Leads and Clients. Optional
                by design: a maintenance window or a personal appointment is
                about nobody, and forcing a link would invent a relationship.
                When set, it also becomes the item's destination, so a
                coordinator can click a Walkthrough straight through to the
                couple it's for instead of landing back on the Calendar. */}
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">
                Related to <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <ScheduleRelationPicker value={blockRelatedTo} onChange={setBlockRelatedTo} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs" htmlFor="schedule-notes">
                Notes / Details <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="schedule-notes"
                value={blockNotes}
                onChange={(e) => setBlockNotes(e.target.value)}
                placeholder="Anything worth remembering about this appointment…"
                rows={3}
                className="min-h-[4.5rem] resize-y text-sm"
              />
            </div>
            {isBookingPlaceholder(blockType) && blockPickerValue !== OPTIONAL_TYPE_NONE && (
              <>
                <div className="space-y-1.5">
                  <Label className="text-xs">Client <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input value={blockClientName} onChange={(e) => setBlockClientName(e.target.value)} placeholder="e.g. Emma & James Smith" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Guest count <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input type="number" min="0" value={blockGuestCount} onChange={(e) => setBlockGuestCount(e.target.value)} placeholder="120" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Estimated revenue <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input value={blockEstimatedRevenue} onChange={(e) => setBlockEstimatedRevenue(e.target.value)} placeholder="$8,500" />
                </div>
              </>
            )}
          </div>
          {isBookingPlaceholder(blockType) && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-heading">You&apos;re placing a Hold on this date.</p>
              <p className="text-xs text-muted-foreground">
                Whether this Hold prevents booking is controlled by your availability settings. You can convert it to a real Lead whenever you&apos;re ready, with nothing to retype.
              </p>
            </div>
          )}

          {/* Recurrence — presets plus a Custom mode. The presets are the same
              four the form has always offered and still mean interval 1;
              Custom exposes the interval and the end condition (a date, a
              number of occurrences, or never) that the model now supports. */}
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Repeat</Label>
                <Select
                  value={blockRecurrenceCustom ? RECURRENCE_CUSTOM : blockRecurrence}
                  onValueChange={(v) => {
                    if (v === RECURRENCE_CUSTOM) {
                      setBlockRecurrenceCustom(true);
                      // Custom needs a real frequency to modify; a series that
                      // repeats "never, every 2" is meaningless.
                      if (blockRecurrence === "none") setBlockRecurrence("weekly");
                      return;
                    }
                    setBlockRecurrenceCustom(false);
                    setBlockRecurrence(v as RecurrenceRule);
                    setBlockRecurrenceInterval("1");
                    if (v === "none") { setBlockRecurrenceEndMode("never"); setBlockRecurrenceEnd(""); }
                  }}
                  items={RECURRENCE_PRESETS}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(RECURRENCE_PRESETS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {blockRecurrenceCustom && (
                <div className="space-y-1.5">
                  <Label className="text-xs">Every</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number" min="1" max="365" className="w-20"
                      value={blockRecurrenceInterval}
                      onChange={(e) => setBlockRecurrenceInterval(e.target.value)}
                      aria-label="Repeat interval"
                    />
                    <Select
                      value={blockRecurrence === "none" ? "weekly" : blockRecurrence}
                      onValueChange={(v) => setBlockRecurrence(v as RecurrenceRule)}
                      items={RECURRENCE_UNITS}
                    >
                      <SelectTrigger className="flex-1" aria-label="Repeat unit"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(RECURRENCE_UNITS).map(([value, label]) => (
                          <SelectItem key={value} value={value}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}
            </div>

            {blockRecurrence !== "none" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Ends</Label>
                  <Select
                    value={blockRecurrenceEndMode}
                    onValueChange={(v) => setBlockRecurrenceEndMode(v as RecurrenceEndMode)}
                    items={RECURRENCE_END_MODES}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(RECURRENCE_END_MODES).map(([value, label]) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {blockRecurrenceEndMode === "on_date" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Repeat until</Label>
                    <Input type="date" value={blockRecurrenceEnd} onChange={(e) => setBlockRecurrenceEnd(e.target.value)} min={blockStart} />
                  </div>
                )}
                {blockRecurrenceEndMode === "after_count" && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Number of times</Label>
                    <Input
                      type="number" min="1" max="500"
                      value={blockRecurrenceCount}
                      onChange={(e) => setBlockRecurrenceCount(e.target.value)}
                    />
                  </div>
                )}
              </div>
            )}

            {blockRecurrence !== "none" && (
              <p className="text-xs text-muted-foreground">{recurrenceSummary}</p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => { setShowBlockForm(false); resetBlockForm(); }} disabled={blockPending}>Cancel</Button>
            <Button type="button" size="sm" disabled={!blockTitle.trim() || !blockStart || blockPending || loadingBlock || (!blockIsAllDay && (!blockStartTime || !blockEndTime))} onClick={handleSaveBlock}>
              {blockPending
                ? (editingBlockId ? "Saving…" : "Adding…")
                : (editingBlockId ? "Save Changes" : "Add Schedule Item")}
            </Button>
          </div>
        </div>
      )}

      <ScheduleItemDetailDialog
        item={viewingBlockId
          ? (items.find((i) => i.type === "calendar_block" && i.rawId === viewingBlockId) ?? null)
          : null}
        open={Boolean(viewingBlockId)}
        onOpenChange={(next) => { if (!next) setViewingBlockId(null); }}
        onEdit={handleEditBlock}
      />

      {view === "week" && (
        <WeekView
          weekStart={weekStart || today} items={items} today={today}
          onEditBlock={handleEditBlock} onViewBlock={handleViewBlock} onDeleteBlock={handleDeleteBlock}
          deletingId={deletingId} deletePending={deletePending}
          tastingEnabled={tastingEnabled}
          showSpaceFilter={showSpaceFilter}
          venueSpaces={venueSpaces}
        />
      )}
      {view === "day" && (
        <DayView
          date={dayDate || today} items={items} today={today}
          onEditBlock={handleEditBlock} onViewBlock={handleViewBlock} onDeleteBlock={handleDeleteBlock}
          deletingId={deletingId} deletePending={deletePending}
          tastingEnabled={tastingEnabled}
          showSpaceFilter={showSpaceFilter}
          venueSpaces={venueSpaces}
        />
      )}
      {view === "agenda" && (
        <AgendaView
          items={items} today={today} year={year} month={month}
          onEditBlock={handleEditBlock} onViewBlock={handleViewBlock} onDeleteBlock={handleDeleteBlock}
          deletingId={deletingId} deletePending={deletePending}
          tastingEnabled={tastingEnabled}
          showSpaceFilter={showSpaceFilter}
          venueSpaces={venueSpaces}
        />
      )}

      {view === "month" && (
      <>
      {/* Phase 11C — interactive FilterBar carries taxonomy (legend removed as duplicate). */}
      <FilterBar filters={filters} onChange={setFilters} presentTypes={presentTypes} staffOptions={staffOptions} spaceOptions={spaceOptions} items={items} />

      {/* Main grid + Schedule companion (Month only) */}
      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <CalendarGrid
          year={year} month={month} items={displayItems}
          selectedDate={selectedDate} today={today}
          onSelectDate={setSelectedDate}
        />

        <aside className="htc-calendar-schedule" data-cal-schedule-panel="" aria-label="Schedule">
          <div data-cal-schedule-header="">
            <p data-cal-schedule-title="">Schedule</p>
          </div>
          <div data-cal-schedule-body="">
            <DayDetail
              date={selectedDate || null}
              items={displayItems}
              onDeleteBlock={handleDeleteBlock}
              onEditBlock={handleEditBlock}
              onViewBlock={handleViewBlock}
              deletingId={deletingId}
              deletePending={deletePending}
            />
          </div>
        </aside>
      </div>

      {/* This month summary */}
      {filteredItems.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground flex items-center gap-2 flex-wrap">
              {MONTH_NAMES[month - 1]} at a glance — {filteredItems.length} item{filteredItems.length !== 1 ? "s" : ""}
              {/* Operational cue (Phase 4) — a count of items Calendar already
                  knows are overdue, not a Readiness recomputation. */}
              {filteredItems.filter((i) => i.subtitle === "Overdue").length > 0 && (
                <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                  {filteredItems.filter((i) => i.subtitle === "Overdue").length} overdue
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(() => {
                // Group by locked top-level Calendar taxonomy — never by
                // appointment classification (Consultation, Walkthrough, …).
                const groups = new Map<string, { label: string; dotColor: string; count: number }>();
                for (const item of filteredItems) {
                  const key = venueCalendarTaxonomyKey(item);
                  if (!key) continue;
                  const label = venueCalendarTaxonomyLabel(key);
                  const meta = resolveItemMeta(item);
                  const existing = groups.get(key);
                  if (existing) existing.count++;
                  else groups.set(key, { label, dotColor: meta.dotColor, count: 1 });
                }
                return [...groups.entries()].map(([key, { label, dotColor, count }]) => {
                  return (
                    <div key={key} className="flex items-center gap-2">
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                        style={{ backgroundColor: `${dotColor}20`, color: dotColor }}
                      >
                        <span className="htc-calendar-dot" style={{ backgroundColor: dotColor }} />
                      </span>
                      <span className="text-sm text-foreground">
                        {count} {label}{count !== 1 ? "s" : ""}
                      </span>
                    </div>
                  );
                });
              })()}
            </div>
          </CardContent>
        </Card>
      )}
      </>
      )}
    </div>
  );
});

