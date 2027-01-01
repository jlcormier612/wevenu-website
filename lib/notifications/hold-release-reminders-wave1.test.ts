import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";

const ROOT = process.cwd();
const MIGRATION = readFileSync(
  join(ROOT, "supabase/migrations/20270415010000_hold_release_reminders_wave1.sql"),
  "utf8",
);
const SECTION = readFileSync(
  join(ROOT, "components/availability/date-holds-section.tsx"),
  "utf8",
);
const SERVICE = readFileSync(join(ROOT, "lib/availability/service.ts"), "utf8");
const ENGINE = readFileSync(join(ROOT, "lib/notifications/engine.ts"), "utf8");
const HOLD_ENGINE = readFileSync(
  join(ROOT, "lib/notifications/hold-reminder-engine.ts"),
  "utf8",
);
const PROCESS = readFileSync(
  join(ROOT, "app/api/notifications/process/route.ts"),
  "utf8",
);
const LEAD_DETAIL = readFileSync(join(ROOT, "components/leads/lead-detail.tsx"), "utf8");

describe("hold release reminders Wave 1 wiring", () => {
  it("migration adds flags, date_hold_id source, lead role, and status trigger", () => {
    assert.match(MIGRATION, /remind_prospect_before_release/);
    assert.match(MIGRATION, /remind_venue_before_release/);
    assert.match(MIGRATION, /date_hold_id/);
    assert.match(MIGRATION, /notify_role in \('coordinator', 'couple', 'vendor', 'team', 'lead'\)/);
    assert.match(MIGRATION, /trg_cancel_hold_release_reminders/);
    assert.match(MIGRATION, /date_holds_release_reminder_flags_check/);
  });

  it("Place Hold shows reminder checkboxes only with auto-release date", () => {
    assert.match(SECTION, /date-hold-release-reminders/);
    assert.match(SECTION, /date-hold-remind-prospect/);
    assert.match(SECTION, /date-hold-remind-venue/);
    assert.match(SECTION, /expiresAt\.trim\(\) \? \(/);
    assert.match(SECTION, /Add an email on this lead to send a prospect reminder/);
    assert.match(SECTION, /setRemindVenue\(true\)/);
    assert.match(LEAD_DETAIL, /leadEmail=\{lead\.email\}/);
  });

  it("create/update/release sync or cancel hold reminders", () => {
    assert.match(SERVICE, /syncHoldRemindersAfterWrite/);
    assert.match(SERVICE, /cancelPendingHoldReleaseReminders/);
    assert.match(SERVICE, /releaseHold/);
  });

  it("task/tour engine excludes hold rows; hold processor is on the cron path", () => {
    assert.match(ENGINE, /\.is\("date_hold_id", null\)/);
    assert.match(HOLD_ENGINE, /processHoldReminders/);
    assert.match(HOLD_ENGINE, /role === "lead"/);
    assert.match(HOLD_ENGINE, /HOLD_RELEASE_VENUE_NOTIFY_TYPE/);
    assert.match(PROCESS, /processHoldReminders/);
  });

  it("prospect hold emails are copied into the lead conversation after send", () => {
    const leadPath = HOLD_ENGINE.slice(
      HOLD_ENGINE.indexOf('if (role === "lead")'),
      HOLD_ENGINE.indexOf('if (role === "coordinator")'),
    );
    assert.match(leadPath, /sendEmail/);
    assert.match(leadPath, /recordExternalClientOutbound/);
    assert.ok(leadPath.indexOf("sendEmail") < leadPath.indexOf("recordExternalClientOutbound"));
  });
});
