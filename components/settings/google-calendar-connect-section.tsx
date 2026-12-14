"use client";

import * as React from "react";

import { useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import {
  disconnectGoogleCalendarAction,
  listGoogleCalendarsAction,
  repairGoogleCalendarSyncAction,
  selectGoogleCalendarAction,
} from "@/app/(app)/settings/google-calendar-actions";
import { SetupGuideLink } from "@/components/help/setup-guide-link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  GoogleCalendarConnection,
  GoogleCalendarListEntry,
  GoogleCalendarSyncLogEntry,
} from "@/lib/google-calendar/types";

function CalendarPicker({
  onSelected,
}: {
  onSelected: () => void;
}) {
  const [calendars, setCalendars] = React.useState<GoogleCalendarListEntry[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [choice, setChoice] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [saving, startSave] = React.useTransition();

  React.useEffect(() => {
    let cancelled = false;
    listGoogleCalendarsAction()
      .then((res) => {
        if (cancelled) return;
        setLoading(false);
        if (!res.ok) {
          setLoadError(res.message);
          setCalendars([]);
          return;
        }
        setCalendars(res.calendars);
        if (res.calendars.length === 0) {
          setLoadError(
            "No writable calendars were found on this Google account. Create or share a venue calendar, then refresh.",
          );
        }
      })
      .catch(() => {
        if (cancelled) return;
        setLoading(false);
        setLoadError("We couldn't load your Google calendars. Try again in a moment.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSave() {
    if (!choice) return;
    startSave(async () => {
      try {
        const result = await selectGoogleCalendarAction(choice);
        if (result.ok) {
          toast.success("Google calendar saved.");
          onSelected();
        } else {
          toast.error(result.message);
        }
      } catch {
        toast.error("We couldn't save that calendar. Try again in a moment.");
      }
    });
  }

  return (
    <div
      className="space-y-3 rounded-lg border border-border bg-[color:var(--htc-canvas,#f7f4ef)] p-4"
      data-testid="google-calendar-picker"
    >
      <div className="space-y-2">
        <p className="text-[15px] font-semibold text-[color:var(--htc-charcoal,#2c2c2c)]">
          Choose a calendar
        </p>
        <p className="text-sm leading-relaxed text-[color:var(--htc-charcoal,#2c2c2c)]">
          Pick the <span className="font-medium">shared venue or operations calendar</span> your
          team already uses — not a personal calendar. Busy time from Hello to Cheers will appear
          only on the calendar you select here.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading calendars…
        </div>
      ) : loadError ? (
        <p className="text-sm text-destructive">{loadError}</p>
      ) : (
        <Select value={choice} onValueChange={setChoice}>
          <SelectTrigger className="bg-background">
            <SelectValue placeholder="Select a Google calendar" />
          </SelectTrigger>
          <SelectContent>
            {(calendars ?? []).map((cal) => (
              <SelectItem key={cal.id} value={cal.id}>
                {cal.summary}
                {cal.primary ? " (primary)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Button type="button" disabled={!choice || saving} onClick={handleSave}>
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        Use this calendar
      </Button>
    </div>
  );
}

export function GoogleCalendarConnectSection({
  connection,
  syncLog,
  pendingJobs,
  connectUrl,
}: {
  connection: GoogleCalendarConnection | null;
  syncLog: GoogleCalendarSyncLogEntry[];
  pendingJobs: number;
  connectUrl: string | null;
}) {
  const searchParams = useSearchParams();
  const routerRefresh = React.useCallback(() => {
    window.location.assign("/settings/integrations#google-calendar");
  }, []);
  const [pending, startTransition] = React.useTransition();
  const isConfigured = Boolean(connectUrl);
  const connected =
    connection &&
    (connection.status === "connected" || connection.status === "connected_pending_calendar");
  const needsCalendar = connection?.status === "connected_pending_calendar" ||
    (connected && !connection?.selectedCalendarId);

  React.useEffect(() => {
    const err = searchParams.get("google_calendar_error");
    const ok = searchParams.get("google_calendar");
    if (err) toast.error(err);
    if (ok === "connected") {
      toast.success("Google account connected. Choose which calendar should receive busy time.");
    }
  }, [searchParams]);

  function handleDisconnect() {
    startTransition(async () => {
      try {
        const result = await disconnectGoogleCalendarAction(true);
        if (result.ok) {
          toast.success("Google Calendar disconnected.");
          routerRefresh();
        } else toast.error(result.message);
      } catch {
        toast.error("Could not disconnect Google Calendar.");
      }
    });
  }

  function handleRepair() {
    startTransition(async () => {
      try {
        const result = await repairGoogleCalendarSyncAction();
        if (result.ok) {
          toast.success("Sync repair started. Orphaned Google busy events will be cleaned up.");
          routerRefresh();
        } else toast.error(result.message);
      } catch {
        toast.error("Could not repair sync.");
      }
    });
  }

  return (
    <Card id="google-calendar" className="scroll-mt-20" data-testid="google-calendar-connect">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <CardTitle className="text-xl">Google Calendar</CardTitle>
            <CardDescription className="max-w-2xl text-[15px] leading-relaxed">
              Mirror busy time from Hello to Cheers onto a shared Google Calendar your team already
              uses — so you do not have to check a second calendar for venue bookings, holds, and
              blocked time.
            </CardDescription>
          </div>
          {connection?.syncReady ? (
            <Badge variant="success">Connected</Badge>
          ) : connected ? (
            <Badge variant="warning">Choose calendar</Badge>
          ) : connection?.status === "error" ? (
            <Badge variant="destructive">Needs attention</Badge>
          ) : (
            <Badge variant="secondary">Not connected</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-3 rounded-lg border border-amber-200/80 bg-amber-50/60 px-4 py-3 text-sm leading-relaxed text-[color:var(--htc-charcoal,#2c2c2c)]">
          <p className="font-semibold">How this works</p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <span className="font-medium">Hello to Cheers is the source of truth</span> for
              bookings, holds, tours, and blocked dates. Availability is always managed here.
            </li>
            <li>
              This connection <span className="font-medium">copies busy time to Google</span> so your
              team can see it on the calendar they already share.
            </li>
            <li>
              <span className="font-medium">
                Editing or deleting events in Google does not free dates in Hello to Cheers.
              </span>{" "}
              To change availability, update the hold, booking, tour, or block in Hello to Cheers —
              Google will update after that.
            </li>
            <li>
              Do not use Google as the place to manage venue inventory.
            </li>
          </ul>
        </div>

        <div className="space-y-2 rounded-lg border border-border px-4 py-3 text-sm leading-relaxed text-[color:var(--htc-charcoal,#2c2c2c)]">
          <p className="font-semibold">Privacy-safe titles</p>
          <p>
            Google calendars are often shared with planners, owners, and a broader ops group. Hello
            to Cheers pushes <span className="font-medium">short, safe titles</span> such as
            “Hold — Ballroom” or “Event — Booked” — not client names, phone numbers, or deposit
            details — so busy time is visible without spreading private guest information.
          </p>
        </div>

        {!connected ? (
          <div className="space-y-3">
            {isConfigured ? (
              <a
                href={connectUrl!}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                Connect Google Calendar
              </a>
            ) : null}
            <div>
              <SetupGuideLink
                href="/help/how-to-connect-google-calendar"
                label="Need a hand? Follow our step-by-step Google Calendar setup guide."
              />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {connection.googleAccountEmail ? (
              <p className="text-sm text-muted-foreground">
                Google account:{" "}
                <span className="font-medium text-foreground">{connection.googleAccountEmail}</span>
              </p>
            ) : null}

            {needsCalendar ? (
              <CalendarPicker onSelected={routerRefresh} />
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-success/25 bg-success/5 px-3 py-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                <p className="text-sm text-foreground">
                  Sending busy time to{" "}
                  <span className="font-medium">
                    {connection.selectedCalendarName ?? "selected calendar"}
                  </span>
                  . Prefer a shared venue calendar over a personal one.
                </p>
              </div>
            )}

            {connection.lastError ? (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div>
                  <p className="font-medium">Sync needs attention</p>
                  <p className="text-muted-foreground">{connection.lastError}</p>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              {connection.lastSyncedAt ? (
                <span>Last synced {new Date(connection.lastSyncedAt).toLocaleString()}</span>
              ) : (
                <span>Not synced yet</span>
              )}
              {pendingJobs > 0 ? <span>· {pendingJobs} pending</span> : null}
              {connection.lastReconcileAt ? (
                <span>· Last repair {new Date(connection.lastReconcileAt).toLocaleString()}</span>
              ) : null}
            </div>

            {connection.syncReady ? (
              <div className="space-y-2 rounded-lg border border-border px-4 py-3 text-sm leading-relaxed text-[color:var(--htc-charcoal,#2c2c2c)]">
                <p className="font-semibold">Repair sync</p>
                <p>
                  Busy time usually updates on its own after you change a hold, booking, tour, or
                  block in Hello to Cheers. Use <span className="font-medium">Repair sync</span> if
                  Google still looks wrong — for example a hold you already released still shows as
                  busy, or a booking is missing from the selected calendar.
                </p>
                <p className="text-muted-foreground">
                  Repair compares Hello to Cheers to Google and cleans up leftover or missing busy
                  events. It does not change availability in Hello to Cheers.
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {connection.syncReady ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={pending}
                  onClick={handleRepair}
                >
                  {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
                  Repair sync
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={handleDisconnect}
              >
                Disconnect
              </Button>
            </div>

            <div>
              <SetupGuideLink
                href="/help/how-to-connect-google-calendar"
                label="Need a hand? Follow our step-by-step Google Calendar setup guide."
              />
            </div>

            {syncLog.length > 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">Recent sync activity</p>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {syncLog.slice(0, 8).map((entry) => (
                    <li key={entry.id}>
                      {new Date(entry.createdAt).toLocaleString()} · {entry.operation} ·{" "}
                      {entry.outcome}
                      {entry.message ? ` — ${entry.message}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
