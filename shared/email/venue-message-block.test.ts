import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createMemoryResendSlotStore, setResendSlotStoreForTests } from "./pacing/acquire";
import { postResendEmail } from "./resend-http";
import {
  checkVenueMessageBlock,
  setVenueMessageBlockLookupForTests,
  VENUE_MESSAGES_BLOCKED,
  type VenueMessageBlockQuery,
} from "./venue-message-block";

const BLOCKED = "11111111-1111-1111-1111-111111111111";
const originalFetch = globalThis.fetch;
const env = { ...process.env };
let providerCalls = 0;

const send = (to: string, extra: { intendedTo?: string[]; venueName?: string } = {}) =>
  postResendEmail({
    apiKey: "test-key",
    body: { from: "a@example.com", to: [to], subject: "s", text: "t" },
    category: "password_recovery",
    ...extra,
  });

beforeEach(() => {
  providerCalls = 0;
  setResendSlotStoreForTests(createMemoryResendSlotStore());
  globalThis.fetch = (async () => {
    providerCalls += 1;
    return new Response(JSON.stringify({ id: "re_1" }), { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = { ...env };
  setResendSlotStoreForTests(null);
  setVenueMessageBlockLookupForTests(null);
});

describe("venue message block", () => {
  it("refuses a blocked venue before the email provider is called", async () => {
    setVenueMessageBlockLookupForTests(async () => BLOCKED);
    const result = await send("client@example.com");
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.kind, "blocked");
    assert.equal(!result.ok && result.kind === "blocked" && result.message, VENUE_MESSAGES_BLOCKED);
    assert.equal(providerCalls, 0);
  });

  it("sends normally again once the block is lifted", async () => {
    let active = true;
    setVenueMessageBlockLookupForTests(async () => (active ? BLOCKED : null));
    assert.equal((await send("client@example.com")).ok, false);
    active = false;
    assert.equal((await send("client@example.com")).ok, true);
    assert.equal(providerCalls, 1);
  });

  it("checks the real recipient and venue, not the Sandbox redirect", async () => {
    const seen: VenueMessageBlockQuery[] = [];
    setVenueMessageBlockLookupForTests(async (q) => {
      seen.push(q);
      return null;
    });
    await send("sandbox@example.com", { intendedTo: ["client@example.com"], venueName: "Venue A" });
    assert.deepEqual(seen, [{ recipients: ["client@example.com"], venueName: "Venue A" }]);
  });

  it("does not send when the check fails", async () => {
    setVenueMessageBlockLookupForTests(async () => {
      throw new Error("down");
    });
    const result = await send("client@example.com");
    assert.equal(!result.ok && result.kind, "pacing");
    assert.equal(providerCalls, 0);
  });

  it("treats a missing database function or odd response as unavailable, null as allowed", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.com";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-role";
    const reply = (body: string, status = 200) => {
      globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch;
      return checkVenueMessageBlock({ venueId: BLOCKED });
    };
    assert.deepEqual(await reply("null"), { status: "allowed" });
    assert.deepEqual(await reply(JSON.stringify(BLOCKED)), { status: "blocked", venueId: BLOCKED });
    assert.deepEqual(await reply("{}", 404), { status: "unavailable" });
    assert.deepEqual(await reply("{}"), { status: "unavailable" });
  });
});
