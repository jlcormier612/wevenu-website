import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("global search finds preparing clients", () => {
  it("supplements search_global with client records that have no lead or event", () => {
    const route = readFileSync(resolve("app/api/search/route.ts"), "utf8");
    const palette = readFileSync(resolve("components/shell/command-palette.tsx"), "utf8");
    assert.match(route, /from\("clients"\)/);
    assert.match(route, /\/clients\/\$\{client\.id\}/);
    assert.match(palette, /"client"/);
    assert.match(palette, /Clients/);
  });

  it("lists direct client workspaces that have no lead on the Clients page", () => {
    const page = readFileSync(resolve("app/(app)/clients/page.tsx"), "utf8");
    assert.match(page, /preparingDirect/);
    assert.match(page, /Preparing, not Booked yet/);
    assert.match(page, /Client workspaces started here appear under Preparing until they are Booked/);
    assert.doesNotMatch(page, /People who have not booked stay on Leads/);
  });

  it("does not call incomplete Stripe setup Payments connected", () => {
    const page = readFileSync(resolve("app/(app)/settings/page.tsx"), "utf8");
    assert.match(page, /Payments setup incomplete/);
    assert.match(page, /venue\.stripeChargesEnabled/);
  });
});
