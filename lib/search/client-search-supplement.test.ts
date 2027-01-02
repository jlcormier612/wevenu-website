import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("global search finds booked clients", () => {
  it("supplements search_global with booked client records", () => {
    const route = readFileSync(resolve("app/api/search/route.ts"), "utf8");
    const palette = readFileSync(resolve("components/shell/command-palette.tsx"), "utf8");
    assert.match(route, /from\("clients"\)/);
    assert.match(route, /\/clients\/\$\{client\.id\}/);
    assert.match(route, /events!inner/);
    assert.doesNotMatch(route, /Preparing/);
    assert.match(palette, /"client"/);
    assert.match(palette, /Clients/);
  });

  it("keeps unbooked people off the Clients page", () => {
    const page = readFileSync(resolve("app/(app)/clients/page.tsx"), "utf8");
    assert.doesNotMatch(page, /preparingDirect/);
    assert.doesNotMatch(page, /Preparing, not Booked yet/);
    assert.match(page, /People who have not booked stay on Leads/);
  });

  it("does not call incomplete Stripe setup Payments connected", () => {
    const page = readFileSync(resolve("app/(app)/settings/page.tsx"), "utf8");
    assert.match(page, /Payments setup incomplete/);
    assert.match(page, /venue\.stripeChargesEnabled/);
  });
});
