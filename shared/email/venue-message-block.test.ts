import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { postResendEmail } from "./resend-http";
import { VENUE_MESSAGES_BLOCKED } from "./venue-message-block";

const originalFetch = globalThis.fetch;
const env = { ...process.env };
const GRANTED = { granted: true, at_ms: 1, critical_count: 1, bulk_count: 0, total: 1 };
const BLOCKED = { granted: false, reason: "venue_blocked", venue_id: "v" };

let calls: { name: string; body: Record<string, unknown> }[] = [];
let checked: () => Response = () => Response.json(GRANTED);
let plain: () => Response = () => Response.json(GRANTED);

const send = (extra: { intendedTo?: string[]; venueName?: string } = {}) =>
  postResendEmail({
    apiKey: "test-key",
    body: { from: "a@example.com", to: ["client@example.com"], subject: "s", text: "t" },
    category: "password_recovery",
    ...extra,
  });
const names = () => calls.map((c) => c.name);

beforeEach(() => {
  calls = [];
  checked = plain = () => Response.json(GRANTED);
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.com";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-role";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const name = String(input).split("/").pop()!;
    calls.push({ name, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    if (name === "acquire_message_send_slot") return checked();
    if (name === "acquire_resend_send_slot") return plain();
    return Response.json({ id: "re_1" });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = { ...env };
});

describe("venue message block on email", () => {
  it("adds no extra request to a normal send", async () => {
    assert.equal((await send()).ok, true);
    assert.deepEqual(names(), ["acquire_message_send_slot", "emails"]);
  });

  it("refuses a blocked venue before the provider, and sends once lifted", async () => {
    checked = () => Response.json(BLOCKED);
    assert.deepEqual(await send(), { ok: false, kind: "blocked", message: VENUE_MESSAGES_BLOCKED });
    assert.deepEqual(names(), ["acquire_message_send_slot"]);
    checked = () => Response.json(GRANTED);
    assert.equal((await send()).ok, true);
  });

  it("checks the real recipient and venue, not the Sandbox redirect", async () => {
    await send({ intendedTo: ["real@example.com"], venueName: "Venue A" });
    assert.deepEqual(calls[0]!.body.p_recipients, ["real@example.com"]);
    assert.equal(calls[0]!.body.p_venue_name, "Venue A");
  });

  it("still sends when the block check is broken or missing", async () => {
    for (const status of [404, 500]) {
      calls = [];
      checked = () => new Response("{}", { status });
      assert.equal((await send()).ok, true);
      assert.deepEqual(names(), ["acquire_message_send_slot", "acquire_resend_send_slot", "emails"]);
    }
  });

  it("keeps pacing fail-closed when the database is down, as before", async () => {
    checked = plain = () => new Response("{}", { status: 500 });
    const result = await send();
    assert.equal(!result.ok && result.kind === "pacing" && result.code, "pacing_unavailable");
    assert.ok(!names().includes("emails"));
  });
});
