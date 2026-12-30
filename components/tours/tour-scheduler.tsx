"use client";

/**
 * LEGACY / UNREACHABLE — do not use for live public tour booking.
 *
 * Live public `/book/[key]` uses `InquiryForm` with venue
 * `accepted_inquiry_event_types` via `getPublicInquiryFormConfig`.
 * This component is not imported by any app route; it retains a hardcoded
 * event-type label list that is NOT the canonical venue-aware builder.
 *
 * If this surface is ever revived, replace the local EVENT_TYPES array with
 * `buildVenueEventTypeOptions` + the venue's accepted inquiry types.
 *
 * TourScheduler — historical public tour booking experience.
 *
 * Flow: Date picker → Time slot grid → Contact form → Confirmation
 */

import * as React from "react";

import { ChevronLeft, ChevronRight, Clock, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { TurnstileWidget } from "@/components/shared/turnstile-widget";
import type { TourSlot, TourVenueInfo } from "@/lib/tours/types";
import { formatPhoneDisplay } from "@/lib/sms/phone";

// Venue Brand Experience Phase 1 — this is the public "front door" for
// tours, so it's customer-facing (prospective couples, not staff). SAGE/
// LINEN below are fallback defaults only, used until each call site has the
// real venue.primaryColor / venue.neutralColor; TAUPE stays a fixed neutral
// gray — it's used for footer/border text, and a venue's own neutral color
// is often near-white, unsafe as a text/border color (same reasoning as the
// couple portal's TAUPE).
const SAGE = "#5D6F5D";
const LINEN = "#F7F5F1";
const TAUPE = "#B8AEA1";
const CREAM = "#F5F4F2";

const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const EVENT_TYPES = ["Wedding","Corporate Event","Social Event","Birthday / Milestone","Other"];

type Step = "calendar" | "form" | "confirm";

function isoDate(y: number, m: number, d: number): string {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function formatReadable(iso: string): string {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}

// ── Calendar ─────────────────────────────────────────────────────────────────

function CalendarPicker({ availableDates, selectedDate, onSelect, month, year, onMonthChange, primaryColor = SAGE }: {
  availableDates: Set<string>;
  selectedDate: string | null;
  onSelect: (d: string) => void;
  month: number; year: number;
  onMonthChange: (m: number, y: number) => void;
  primaryColor?: string;
}) {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const today = new Date(); today.setHours(0,0,0,0);
  const cells: (number | null)[] = Array(firstDay).fill(null);
  for (let i = 1; i <= daysInMonth; i++) cells.push(i);
  while (cells.length % 7 !== 0) cells.push(null);

  function prevMonth() { if (month === 0) onMonthChange(11, year - 1); else onMonthChange(month - 1, year); }
  function nextMonth() { if (month === 11) onMonthChange(0, year + 1); else onMonthChange(month + 1, year); }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <button type="button" onClick={prevMonth} aria-label="Previous month" className="p-2.5 rounded-lg hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronLeft className="h-4 w-4" /></button>
        <p className="font-semibold text-heading">{MONTHS[month]} {year}</p>
        <button type="button" onClick={nextMonth} aria-label="Next month" className="p-2.5 rounded-lg hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className="grid grid-cols-7 gap-0.5">
        {DAYS.map((d) => <p key={d} className="text-center text-[11px] font-medium text-muted-foreground py-1">{d}</p>)}
        {cells.map((day, i) => {
          if (!day) return <div key={`empty-${i}`} />;
          const iso = isoDate(year, month, day);
          const isAvail = availableDates.has(iso);
          const isPast = new Date(year, month, day) < today;
          const isSel = iso === selectedDate;
          return (
            <button key={iso} type="button" disabled={!isAvail || isPast}
              onClick={() => onSelect(iso)}
              className={`rounded-lg py-2 text-sm font-medium transition-colors text-center ${
                isSel ? "text-white" : isAvail && !isPast ? "text-heading hover:bg-muted" : "text-muted-foreground/40"
              }`}
              style={isSel ? { background: primaryColor } : isAvail && !isPast ? { background: `color-mix(in srgb, ${primaryColor} 8%, transparent)` } : {}}>
              {day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Time Slot Grid ────────────────────────────────────────────────────────────

function TimeSlots({ slots, selectedSlot, onSelect, primaryColor = SAGE }: { slots: TourSlot[]; selectedSlot: TourSlot | null; onSelect: (s: TourSlot) => void; primaryColor?: string }) {
  if (!slots.length) {
    return <p className="text-sm text-muted-foreground text-center py-6">No available times on this date. Please select a different day.</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {slots.map((slot) => {
        const isSel = selectedSlot?.start === slot.start;
        return (
          <button key={slot.start} type="button" onClick={() => onSelect(slot)}
            className="rounded-sm border py-3 text-sm font-medium transition-colors"
            style={isSel ? { background: primaryColor, borderColor: primaryColor, color: "white" } : { borderColor: "#DED6CA", color: "#333" }}>
            <Clock className="h-3.5 w-3.5 inline mr-1 opacity-60" />
            {slot.time}
          </button>
        );
      })}
    </div>
  );
}

// ── Contact Form ─────────────────────────────────────────────────────────────

type FormFields = {
  firstName: string; lastName: string; partnerName: string;
  email: string; phone: string; eventType: string;
  eventDate: string; guestCount: string; notes: string;
};

const EMPTY: FormFields = { firstName: "", lastName: "", partnerName: "", email: "", phone: "", eventType: "", eventDate: "", guestCount: "", notes: "" };

function ContactForm({ onSubmit, pending }: { onSubmit: (f: FormFields, turnstileToken: string | null) => void; pending: boolean }) {
  const [f, setF] = React.useState<FormFields>(EMPTY);
  const [turnstileToken, setTurnstileToken] = React.useState<string | null>(null);
  const set = <K extends keyof FormFields>(k: K, v: string) => setF((p) => ({ ...p, [k]: v }));

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Your first name *</Label>
          <Input value={f.firstName} onChange={(e) => set("firstName", e.target.value)} placeholder="Emily" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Last name *</Label>
          <Input value={f.lastName} onChange={(e) => set("lastName", e.target.value)} placeholder="Carter" />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label className="text-xs">Partner's name <span className="font-normal text-muted-foreground">(if applicable)</span></Label>
          <Input value={f.partnerName} onChange={(e) => set("partnerName", e.target.value)} placeholder="James Carter" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Email address *</Label>
          <Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="emily@example.com" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Phone <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input type="tel" value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="(555) 234-5678" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Event type</Label>
          <select value={f.eventType} onChange={(e) => set("eventType", e.target.value)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm">
            <option value="">Select…</option>
            {EVENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Approximate event date <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input type="date" value={f.eventDate} onChange={(e) => set("eventDate", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Estimated guest count <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Input type="number" min="1" value={f.guestCount} onChange={(e) => set("guestCount", e.target.value)} placeholder="150" />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label className="text-xs">Anything you'd like us to know? <span className="font-normal text-muted-foreground">(optional)</span></Label>
          <Textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Questions, specific needs, or anything you'd like to share…" />
        </div>
      </div>
      <div className="flex justify-center">
        <TurnstileWidget onToken={setTurnstileToken} />
      </div>
      <Button type="button" className="w-full"
        disabled={!f.firstName.trim() || !f.lastName.trim() || !f.email.trim() || pending}
        onClick={() => onSubmit(f, turnstileToken)}>
        {pending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Booking your tour…</> : "Confirm Tour →"}
      </Button>
    </div>
  );
}

// ── Confirmation ─────────────────────────────────────────────────────────────

function buildGoogleCalendarUrl(scheduledAt: string, duration: number, venueName: string): string {
  const start = new Date(scheduledAt);
  const end   = new Date(start.getTime() + duration * 60000);
  const fmt   = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Tour at ${venueName}`)}&dates=${fmt(start)}/${fmt(end)}&details=${encodeURIComponent(`Your ${duration}-minute venue tour at ${venueName}.`)}`;
}

function buildIcsDataUrl(scheduledAt: string, duration: number, venueName: string, address?: string | null): string {
  const start    = new Date(scheduledAt);
  const end      = new Date(start.getTime() + duration * 60000);
  const fmt      = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");
  const uid      = `tour-${Date.now()}@${venueName.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "venue"}.invalid`;
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tour Scheduler//EN",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${fmt(new Date())}Z`,
    `DTSTART:${fmt(start)}Z`,
    `DTEND:${fmt(end)}Z`,
    `SUMMARY:Tour at ${venueName}`,
    address ? `LOCATION:${address}` : null,
    `DESCRIPTION:Your ${duration}-minute venue tour at ${venueName}.`,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
}

type ConfirmationProps = {
  venueName: string;
  scheduledAt: string;
  duration: number;
  venuePhone?: string | null;
  venueEmail?: string | null;
  addressLine1?: string | null;
  city?: string | null;
  stateRegion?: string | null;
  primaryColor?: string;
};

function Confirmation({ venueName, scheduledAt, duration, venuePhone, venueEmail, addressLine1, city, stateRegion, primaryColor = SAGE }: ConfirmationProps) {
  const addressLine = [addressLine1, [city, stateRegion].filter(Boolean).join(", ")].filter(Boolean).join(", ");
  const gcalUrl  = buildGoogleCalendarUrl(scheduledAt, duration, venueName);
  const icsUrl   = buildIcsDataUrl(scheduledAt, duration, venueName, addressLine || null);

  return (
    <div className="py-8 text-center space-y-5">
      <div className="h-16 w-16 rounded-full mx-auto flex items-center justify-center" style={{ background: `color-mix(in srgb, ${primaryColor} 13%, transparent)` }}>
        <span className="text-3xl">🌿</span>
      </div>
      <div>
        <h2 className="font-heading text-2xl font-semibold text-heading">You&apos;re confirmed!</h2>
        <p className="text-sm text-muted-foreground mt-1">We&apos;re looking forward to meeting you.</p>
      </div>

      {/* Tour details card */}
      <div className="rounded-sm border border-border bg-muted/30 p-5 text-left space-y-2 max-w-xs mx-auto">
        <p className="text-sm font-semibold text-heading">{venueName}</p>
        <p className="text-sm text-muted-foreground">📅 {formatReadable(scheduledAt.slice(0, 10))}</p>
        <p className="text-sm text-muted-foreground">🕐 {formatTime(scheduledAt)} · {duration} minutes</p>
        {addressLine && <p className="text-sm text-muted-foreground">📍 {addressLine}</p>}
        {venuePhone  && <p className="text-sm text-muted-foreground">📞 {formatPhoneDisplay(venuePhone)}</p>}
        {venueEmail  && <p className="text-sm text-muted-foreground">✉️ {venueEmail}</p>}
      </div>

      {/* Calendar links */}
      <div className="flex items-center justify-center gap-3 flex-wrap">
        <a href={gcalUrl} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-sm border transition-colors hover:opacity-80"
          style={{ borderColor: primaryColor, color: primaryColor, background: `color-mix(in srgb, ${primaryColor} 6%, transparent)` }}>
          📅 Add to Google Calendar
        </a>
        <a href={icsUrl} download="tour.ics"
          className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-sm border transition-colors hover:opacity-80"
          style={{ borderColor: "#B8AEA1", color: "#5A5550", background: "#F5F4F2" }}>
          📥 Download .ics
        </a>
      </div>

      <p className="text-xs text-muted-foreground">A scheduling email has been sent to your inbox. Confirm from that email to lock in the tour.</p>
    </div>
  );
}

// ── Shell ─────────────────────────────────────────────────────────────────────

export function TourScheduler({ tourKey, venue }: { tourKey: string; venue: TourVenueInfo }) {
  const today = new Date();
  const [step, setStep] = React.useState<Step>("calendar");
  const [month, setMonth] = React.useState(today.getMonth());
  const [year, setYear] = React.useState(today.getFullYear());
  const [slots, setSlots] = React.useState<TourSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = React.useState(false);
  const [selectedDate, setSelectedDate] = React.useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = React.useState<TourSlot | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [confirmation, setConfirmation] = React.useState<{ scheduledAt: string; duration: number } | null>(null);


  // Fetch slots for the current month view
  React.useEffect(() => {
    setLoadingSlots(true);
    const start = isoDate(year, month, 1);
    const last = new Date(year, month + 1, 0).getDate();
    const end = isoDate(year, month, last);
    fetch(`/api/tours/slots?key=${tourKey}&start=${start}&end=${end}`)
      .then((r) => r.json())
      .then((d: { slots: TourSlot[] }) => { setSlots(d.slots ?? []); })
      .catch(() => {})
      .finally(() => setLoadingSlots(false));
  }, [tourKey, month, year]);

  const availableDates = new Set(slots.map((s) => s.date));
  const slotsForDate = selectedDate ? slots.filter((s) => s.date === selectedDate) : [];

  function handleDateSelect(d: string) {
    setSelectedDate(d);
    setSelectedSlot(null);
  }

  function handleSlotSelect(s: TourSlot) {
    setSelectedSlot(s);
    setStep("form");
  }

  async function handleFormSubmit(fields: { firstName: string; lastName: string; partnerName: string; email: string; phone: string; eventType: string; eventDate: string; guestCount: string; notes: string }, turnstileToken: string | null) {
    if (!selectedSlot) return;
    setSubmitting(true);
    try {
      const qrCampaignId = new URLSearchParams(window.location.search).get("qr");
      const res = await fetch("/api/tours/book", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: tourKey, slotStart: selectedSlot.start, ...fields, guestCount: fields.guestCount ? parseInt(fields.guestCount) : null, turnstileToken, qrCampaignId }),
      });
      const data = await res.json() as { ok: boolean; error?: string; scheduledAt?: string; duration?: number; checkoutUrl?: string };
      if (!data.ok) { toast.error(data.error ?? "Could not complete booking. Please try again."); }
      else if (data.checkoutUrl) { window.location.assign(data.checkoutUrl); }
      else if (data.scheduledAt) { setConfirmation({ scheduledAt: data.scheduledAt, duration: data.duration ?? venue.duration }); setStep("confirm"); }
      else { toast.error("Your tour is not booked yet. Please complete the payment step."); }
    } catch { toast.error("Something went wrong. Please try again."); }
    finally { setSubmitting(false); }
  }

  if (step === "confirm" && confirmation) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: venue.neutralColor ?? LINEN }}>
        <header className="border-b border-[#DED6CA] bg-white px-6 py-4 flex items-center gap-3">
          {venue.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={venue.logoUrl} alt="" className="h-7 w-7 rounded-full object-cover shrink-0" />
          )}
          <p className="text-sm font-semibold text-heading">{venue.name}</p>
        </header>
        <main className="flex-1 max-w-md mx-auto w-full px-4 py-8">
          <Confirmation
            venueName={venue.name}
            scheduledAt={confirmation.scheduledAt}
            duration={confirmation.duration}
            venuePhone={venue.phone}
            venueEmail={venue.email}
            addressLine1={venue.addressLine1}
            city={venue.city}
            stateRegion={venue.stateRegion}
            primaryColor={venue.primaryColor}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ background: venue.neutralColor ?? LINEN }}>
      {/* Header */}
      <header className="border-b border-[#DED6CA] bg-white px-6 py-4 space-y-0.5">
        <div className="flex items-center gap-3">
          {venue.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={venue.logoUrl} alt="" className="h-7 w-7 rounded-full object-cover shrink-0" />
          )}
          <p className="text-xs text-muted-foreground">{venue.name}</p>
        </div>
        <p className="font-heading text-lg font-semibold text-heading">{venue.headline}</p>
        {venue.description && <p className="text-xs text-muted-foreground">{venue.description}</p>}
      </header>

      <main className="flex-1 max-w-md mx-auto w-full px-4 py-6 space-y-6">
        {step === "calendar" && (
          <>
            {/* Calendar */}
            <div className="rounded-sm border border-border bg-card p-5">
              {loadingSlots ? (
                <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
              ) : (
                <CalendarPicker availableDates={availableDates} selectedDate={selectedDate}
                  onSelect={handleDateSelect} month={month} year={year}
                  onMonthChange={(m, y) => { setMonth(m); setYear(y); setSelectedDate(null); setSelectedSlot(null); }}
                  primaryColor={venue.primaryColor} />
              )}
            </div>

            {/* Time slots */}
            {selectedDate && (
              <div className="rounded-sm border border-border bg-card p-5 space-y-3">
                <p className="text-sm font-semibold text-heading">{formatReadable(selectedDate)}</p>
                <TimeSlots slots={slotsForDate} selectedSlot={selectedSlot} onSelect={handleSlotSelect} primaryColor={venue.primaryColor} />
              </div>
            )}

            {!selectedDate && !loadingSlots && (
              <p className="text-center text-sm text-muted-foreground">
                {availableDates.size > 0 ? "Select a highlighted date to see available times." : "No tour times available this month. Try the next month."}
              </p>
            )}
          </>
        )}

        {step === "form" && selectedSlot && (
          <div className="rounded-sm border border-border bg-card p-5 space-y-4">
            <div>
              <button type="button" onClick={() => setStep("calendar")} className="text-xs text-muted-foreground hover:text-foreground mb-3 flex items-center gap-1">
                <ChevronLeft className="h-3.5 w-3.5" /> Back
              </button>
              <p className="text-sm font-semibold text-heading">
                {formatReadable(selectedSlot.date)} at {selectedSlot.time}
              </p>
              <p className="text-xs text-muted-foreground">{venue.duration}-minute tour at {venue.name}</p>
            </div>
            <ContactForm onSubmit={handleFormSubmit} pending={submitting} />
          </div>
        )}
      </main>

      <footer className="text-center py-4 text-[10px]" style={{ color: TAUPE }}>
        {venue.name}
      </footer>
    </div>
  );
}
