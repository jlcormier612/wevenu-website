"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { getTourSlotPreviewAction } from "@/app/(app)/settings/tour-actions";
import { publicTourSchedulingPath } from "@/lib/tours/public-link";
import type { TourSettings } from "@/lib/tours/types";

function localIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function TourSlotPreview({ refreshKey }: { refreshKey: number }) {
  const [slots, setSlots] = React.useState<{ start: string; time: string; date: string }[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [activeKey, setActiveKey] = React.useState(refreshKey);
  if (activeKey !== refreshKey) {
    setActiveKey(refreshKey);
    setLoading(true);
  }
  React.useEffect(() => {
    let cancelled = false;
    const today = new Date();
    const start = localIsoDate(today);
    const end = localIsoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 14));
    getTourSlotPreviewAction(start, end)
      .then((next) => { if (!cancelled) setSlots(next ?? []); })
      .catch(() => { if (!cancelled) setSlots([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [refreshKey]);

  if (loading) return <p className="text-xs text-muted-foreground">Loading available slots…</p>;
  if (!slots.length) return <p className="text-xs text-muted-foreground">No slots available in the next 14 days.</p>;

  const grouped = slots.reduce<Record<string, string[]>>((acc, s) => {
    if (!acc[s.date]) acc[s.date] = [];
    acc[s.date].push(s.time);
    return acc;
  }, {});

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Preview: slots clients would see in the next 14 days ({slots.length} total)</p>
      <div className="space-y-1.5 max-h-32 overflow-y-auto">
        {Object.entries(grouped).slice(0, 5).map(([date, times]) => (
          <div key={date} className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-medium text-heading min-w-[90px]">
              {new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
            </span>
            {times.map(t => <Badge key={t} variant="outline" className="text-[10px] h-5">{t}</Badge>)}
          </div>
        ))}
        {Object.keys(grouped).length > 5 && <p className="text-[10px] text-muted-foreground">+ {Object.keys(grouped).length - 5} more days…</p>}
      </div>
    </div>
  );
}

type Props = {
  initialSettings: TourSettings;
  /**
   * "inline" keeps the slot preview in this form (Setup Hub).
   * "external" lets Availability & Capacity render it after weekly hours.
   */
  slotPreview?: "inline" | "external";
  /** Bumps when weekly hours or blocked dates are saved on the same page. */
  availabilityRevision?: number;
  onSaved?: () => void;
};

// Booking-page fields save through updateTourSettingsAction. Weekly hours
// and blocked dates stay on TourAvailabilityEditor and their own actions.
export function TourSettingsSection({
  initialSettings,
  slotPreview = "inline",
  availabilityRevision = 0,
  onSaved,
}: Props) {
  const router = useRouter();
  const [s, setS] = React.useState(initialSettings);
  const [saving, startSave] = React.useTransition();
  const [previewRefreshKey, setPreviewRefreshKey] = React.useState(0);

  // Relative path only in render — absolute origin must not branch on `window`
  // or React hydration #418 fires (server relative vs client absolute).
  const bookingUrl = publicTourSchedulingPath(s.tourEmbedKey) ?? "";
  function absoluteBookingUrl() {
    if (!bookingUrl) return "";
    return `${window.location.origin}${bookingUrl}`;
  }

  function set<K extends keyof TourSettings>(k: K, v: TourSettings[K]) {
    setS((p) => ({ ...p, [k]: v }));
  }

  function handleSave() {
    startSave(async () => {
      const { updateTourSettingsAction } = await import("@/app/(app)/settings/tour-actions");
      const result = await updateTourSettingsAction(s);
      if (result.ok) {
        toast.success("Tour settings saved.");
        setPreviewRefreshKey((n) => n + 1);
        onSaved?.();
        router.refresh();
      } else {
        toast.error("Could not save settings.");
      }
    });
  }

  const previewKey = previewRefreshKey + availabilityRevision;

  return (
    <div className="space-y-8">
      <section className="space-y-4" data-testid="online-tour-booking">
        <div>
          <h3 className="text-sm font-semibold text-heading">Online tour booking</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Turn the public booking page on or off, and set the headline clients see. The booking link does not change.
          </p>
        </div>
      {/* Enable toggle — Off means Not offered, a complete business choice */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-3">
          <Switch checked={s.tourSchedulingEnabled} onCheckedChange={(v) => set("tourSchedulingEnabled", v)} />
          <Label className="cursor-pointer">Offer online tour booking</Label>
        </div>
        <p className="text-xs text-muted-foreground pl-0 sm:pl-[52px]">
          {s.tourSchedulingEnabled
            ? "Clients can book tours online."
            : "Not offered — a complete answer. You can turn this on later if you start offering tours."}
        </p>
      </div>

      {s.tourSchedulingEnabled && (
        <>
          {/* Booking link */}
          <div className="space-y-1.5">
            <Label className="text-xs">Booking link</Label>
            <p className="text-xs text-muted-foreground">
              General public link for your website. For a lead who already inquired (or has a hold), open
              their lead and use Copy scheduling link instead.
            </p>
            <div className="flex gap-2">
              <div className="flex-1 rounded-lg border border-border bg-muted/40 px-3 py-2">
                <p className="text-[11px] font-mono text-muted-foreground break-all">{bookingUrl}</p>
              </div>
              <Button type="button" variant="outline" size="sm" className="shrink-0"
                onClick={() => {
                  navigator.clipboard.writeText(absoluteBookingUrl());
                  toast.success("General tour booking link copied. Use Copy scheduling link on a lead for personal links.");
                }}>
                <Copy className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="outline" size="sm" className="shrink-0"
                onClick={() => window.open(absoluteBookingUrl(), "_blank")}>
                <ExternalLink className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Page copy */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Page headline</Label>
              <Input value={s.tourPageHeadline ?? ""} onChange={(e) => set("tourPageHeadline", e.target.value)} placeholder="Schedule a Tour" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs">Description <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Textarea rows={2} value={s.tourPageDescription ?? ""} onChange={(e) => set("tourPageDescription", e.target.value)} placeholder="Tours run Tuesday–Saturday, 10am–4pm. We'd love to show you around." />
            </div>
          </div>
        </>
      )}
      </section>

      {s.tourSchedulingEnabled && (
        <>
          <section className="space-y-3" data-testid="tour-booking-rules">
            <div>
              <h3 className="text-sm font-semibold text-heading">Tour booking rules</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                How long a tour lasts, the gap between tours, and how soon or how far ahead a client can book.
              </p>
            </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Tour duration (minutes)</Label>
              <Input type="number" min="15" max="480" value={s.tourDurationMinutes}
                onChange={(e) => set("tourDurationMinutes", parseInt(e.target.value) || 60)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Buffer between tours (minutes)</Label>
              <Input type="number" min="0" max="120" value={s.tourBufferMinutes}
                onChange={(e) => set("tourBufferMinutes", parseInt(e.target.value) || 0)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Minimum notice (hours)</Label>
              <p className="text-[10px] text-muted-foreground">Clients can&apos;t book tours less than {s.tourMinNoticeHours} hours from now.</p>
              <Input type="number" min="0" value={s.tourMinNoticeHours}
                onChange={(e) => set("tourMinNoticeHours", parseInt(e.target.value) || 24)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Max advance booking (days)</Label>
              <p className="text-[10px] text-muted-foreground">How far in advance clients can schedule.</p>
              <Input type="number" min="1" max="365" value={s.tourMaxAdvanceDays}
                onChange={(e) => set("tourMaxAdvanceDays", parseInt(e.target.value) || 90)} />
            </div>
          </div>
          </section>

          <section className="rounded-xl border border-border bg-muted/20 p-4 space-y-3" data-testid="before-a-tour-is-booked">
            <h3 className="text-sm font-semibold text-heading">Before a tour is booked</h3>
            <p className="text-xs text-muted-foreground">
              Online visitors can book a tour immediately, or you can ask them to save a card or pay a tour fee first. A tour is never held until that step succeeds.
            </p>
            {!s.tourProtectionEligible && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Connect online payments and finish account setup before offering a card or fee step. Until then, visitors book tours normally.
              </p>
            )}
            <div className="space-y-2">
              <label className="flex items-start gap-3 rounded-lg border border-border px-3 py-2.5">
                <input
                  type="radio"
                  name="tour-protection"
                  className="mt-1"
                  checked={s.tourProtectionMode === "none"}
                  onChange={() => set("tourProtectionMode", "none")}
                />
                <span>
                  <span className="block text-sm font-medium text-heading">Book the tour immediately</span>
                  <span className="block text-xs text-muted-foreground">No extra step. The appointment is created when they submit.</span>
                </span>
              </label>
              <label className={`flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 ${!s.tourProtectionEligible ? "opacity-60" : ""}`}>
                <input
                  type="radio"
                  name="tour-protection"
                  className="mt-1"
                  disabled={!s.tourProtectionEligible}
                  checked={s.tourProtectionMode === "setup"}
                  onChange={() => set("tourProtectionMode", "setup")}
                />
                <span>
                  <span className="block text-sm font-medium text-heading">Save a card on file first</span>
                  <span className="block text-xs text-muted-foreground">They are not charged just for saving a card. The tour is booked only after that step succeeds.</span>
                </span>
              </label>
              <label className={`flex items-start gap-3 rounded-lg border border-border px-3 py-2.5 ${!s.tourProtectionEligible ? "opacity-60" : ""}`}>
                <input
                  type="radio"
                  name="tour-protection"
                  className="mt-1"
                  disabled={!s.tourProtectionEligible}
                  checked={s.tourProtectionMode === "fee"}
                  onChange={() => set("tourProtectionMode", "fee")}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-heading">Collect a tour fee first</span>
                  <span className="block text-xs text-muted-foreground">The fee is paid to your venue. It is not an event invoice. The tour is booked only after payment succeeds.</span>
                </span>
              </label>
            </div>
            {s.tourProtectionMode === "fee" && (
              <div className="space-y-1.5 max-w-xs">
                <Label className="text-xs">Tour fee (USD)</Label>
                <Input
                  type="number"
                  min="1"
                  step="0.01"
                  value={(s.tourProtectionFeeCents / 100).toFixed(2)}
                  onChange={(e) => set("tourProtectionFeeCents", Math.round((parseFloat(e.target.value) || 0) * 100))}
                  disabled={!s.tourProtectionEligible}
                />
              </div>
            )}
          </section>

          {slotPreview === "inline" ? (
            <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2" data-testid="available-slot-preview">
              <h3 className="text-sm font-semibold text-heading">Available slot preview</h3>
              <p className="text-xs text-muted-foreground">
                These times come from the saved booking rules, weekly hours, and blocked dates. This list is not a separate schedule.
              </p>
              <TourSlotPreview refreshKey={previewKey} />
            </div>
          ) : null}
        </>
      )}

      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={handleSave} disabled={saving}>
          {saving ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Saving…</> : "Save Tour Settings"}
        </Button>
      </div>
    </div>
  );
}
