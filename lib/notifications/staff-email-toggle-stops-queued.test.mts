/**
 * A staff notification email that was queued while its toggle was on must not
 * send after the venue turns that toggle off. New message already re-checks;
 * this covers the other Email notification toggles.
 */
import assert from "node:assert/strict";
import { before, beforeEach, describe, it, mock } from "node:test";

type Row = Record<string, unknown>;

const VENUE = "venue-1";
const emails: string[] = [];
let prefs: Row | null = null;
let prefsFail = false;
let notifications: Row[] = [];

mock.module("@/lib/email/send", {
  namedExports: {
    sendEmail: async ({ to }: { to: string }) => {
      emails.push(to);
      return { ok: true, method: "resend", providerId: "email-1" };
    },
  },
});

const db = {
  from(table: string) {
    const equals: [string, unknown][] = [];
    const isNull: string[] = [];
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    const matching = () => notifications.filter((row) =>
      equals.every(([col, value]) => row[col] === value)
      && isNull.every((col) => row[col] == null));
    const run = () => {
      if (table === "venue_notification_preferences") {
        return prefsFail
          ? { data: null, error: { message: "lookup failed" } }
          : { data: prefs, error: null };
      }
      if (table === "venues") {
        return { data: { email: "venue@example.test", name: "The Venue" }, error: null };
      }
      if (table === "notification_log") {
        return { data: null, error: null };
      }
      if (table !== "venue_notifications") return { data: null, error: null };
      if (op === "insert") return { data: null, error: null };
      const found = matching();
      if (op === "update") for (const row of found) Object.assign(row, payload);
      return { data: found.map((row) => ({ ...row })), error: null };
    };
    const chain: Record<string, unknown> = {
      select() { return chain; },
      insert(row: Row) { op = "insert"; payload = row; return chain; },
      update(row: Row) { op = "update"; payload = row; return chain; },
      eq(col: string, value: unknown) { equals.push([col, value]); return chain; },
      is(col: string) { isNull.push(col); return chain; },
      maybeSingle() {
        const { data, error } = run() as { data: unknown; error: unknown };
        return Promise.resolve({ data: Array.isArray(data) ? data[0] ?? null : data, error });
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve(run()).then(resolve, reject);
      },
    };
    for (const name of ["lte", "in", "order", "limit"]) chain[name] = () => chain;
    return chain;
  },
};

let processEmails: (options: undefined, supabase: typeof db) => Promise<{
  sent: number; skipped: number; failed: number; errors: string[];
}>;

before(async () => {
  const { processVenueNotificationEmails } = await import("@/lib/notifications/obligation-engine");
  processEmails = (options, supabase) => processVenueNotificationEmails(options, supabase as never);
});

function queue(type: string) {
  notifications = [{
    id: "note-1",
    venue_id: VENUE,
    type,
    title: "Payment overdue",
    body: "A payment is overdue.",
    link: "/payments",
    needs_email: true,
    emailed_at: null,
    email_attempt_count: 0,
    email_next_attempt_at: "2026-12-28T15:00:00.000Z",
  }];
}

beforeEach(() => {
  emails.length = 0;
  prefs = null;
  prefsFail = false;
});

describe("staff notification emails already waiting to send", () => {
  it("stop without an email once that toggle is turned off", async () => {
    queue("payment_overdue");
    prefs = { pref_payment_overdue: false };
    const result = await processEmails(undefined, db);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(emails, []);
    assert.equal(result.skipped, 1);
    assert.equal(notifications[0]?.emailed_at != null, true);
    assert.equal(notifications[0]?.needs_email, true);
  });

  it("still send while that toggle stays on", async () => {
    queue("new_lead");
    prefs = { pref_new_lead: true };
    const result = await processEmails(undefined, db);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(emails, ["venue@example.test"]);
    assert.equal(result.sent, 1);
    assert.equal(notifications[0]?.emailed_at != null, true);
  });

  it("use the quiet defaults when the venue has never saved preferences", async () => {
    queue("payment_received");
    const result = await processEmails(undefined, db);
    assert.deepEqual(emails, []);
    assert.equal(result.skipped, 1);

    queue("new_lead");
    const sent = await processEmails(undefined, db);
    assert.deepEqual(emails, ["venue@example.test"]);
    assert.equal(sent.sent, 1);
  });

  it("wait and try again when the setting cannot be read", async () => {
    queue("tour_scheduled");
    prefsFail = true;
    const result = await processEmails(undefined, db);
    assert.deepEqual(emails, []);
    assert.equal(result.failed, 1);
    assert.equal(notifications[0]?.emailed_at, null);
  });

  it("leave a different toggle alone", async () => {
    queue("payment_overdue");
    prefs = { pref_payment_overdue: true, pref_new_lead: false };
    const result = await processEmails(undefined, db);
    assert.deepEqual(emails, ["venue@example.test"]);
    assert.equal(result.sent, 1);
  });
});
