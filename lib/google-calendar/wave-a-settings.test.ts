/**
 * Wave A settings + wiring regressions.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("Google Calendar Wave A — settings copy and safeguards", () => {
  const section = read("components/settings/google-calendar-connect-section.tsx");
  const migration = read("supabase/migrations/20270416010000_google_calendar_wave_a.sql");
  const availability = read("lib/availability/service.ts");

  it("warns that Google edits do not free HTC dates", () => {
    assert.match(section, /Editing or deleting events in Google does not free dates in Hello to Cheers/);
    assert.match(section, /Hello to Cheers is the source of truth/);
    assert.match(section, /Do not use Google as the place to manage venue inventory/);
  });

  it("explains short privacy-safe titles and shared calendar choice", () => {
    assert.match(section, /Privacy-safe titles/);
    assert.match(section, /Hold — Ballroom/);
    assert.match(section, /Event — Booked/);
    assert.match(section, /shared venue or operations calendar/);
    assert.match(section, /not a personal calendar/);
  });

  it("exposes Repair sync for orphan cleanup", () => {
    assert.match(section, /Repair sync/);
    assert.match(section, /repairGoogleCalendarSyncAction/);
    assert.match(section, /Busy time usually updates on its own/);
    assert.match(section, /hold you already released still shows as\s+busy/);
    assert.match(section, /does not change availability in Hello to Cheers/);
  });

  it("Repair / reconcile backfills existing occupancy and uses real events columns", () => {
    const reconcile = read("lib/google-calendar/reconcile.ts");
    const loader = read("lib/google-calendar/source-loader.ts");
    const service = read("lib/google-calendar/service.ts");
    assert.match(reconcile, /listSyncableOccupancySources/);
    assert.match(reconcile, /Backfill: queue upserts for live occupancy/);
    assert.match(loader, /listSyncableOccupancySources/);
    assert.match(loader, /\.select\("id,event_date,start_time,end_time,booked_at,status"\)/);
    assert.doesNotMatch(loader, /\.select\([^)]*cancelled_at/);
    assert.match(service, /for \(let round = 0; round < 40/);
  });

  it("gates Connect on isConfigured like other integrations", () => {
    assert.match(section, /isConfigured \? \(/);
    assert.match(section, /Connect Google Calendar/);
  });

  it("links the step-by-step Google Calendar setup guide", () => {
    assert.match(section, /\/help\/how-to-connect-google-calendar/);
    assert.match(section, /Need a hand\? Follow our step-by-step Google Calendar setup guide\./);
  });

  it("schema requires calendar selection before sync and short titles only", () => {
    assert.match(migration, /connected_pending_calendar/);
    assert.match(migration, /title_mode/);
    assert.match(migration, /check \(title_mode in \('short'\)\)/);
    assert.match(migration, /google_calendar_sync_mappings/);
    assert.match(migration, /google_calendar_sync_queue/);
  });

  it("hold and block mutations enqueue Google Calendar sync", () => {
    assert.match(availability, /enqueueGoogleCalendarSync\(venueId, "date_hold"/);
    assert.match(availability, /enqueueGoogleCalendarSync\(venueId, "calendar_block"/);
  });

  it("Wave B FreeBusy is not wired in this wave", () => {
    assert.doesNotMatch(section, /FreeBusy|free.?busy|Wave B/i);
    assert.doesNotMatch(migration, /free.?busy/i);
  });
});
