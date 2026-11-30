import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const page = readFileSync(resolve("app/(app)/settings/page.tsx"), "utf8");
const tabs = readFileSync(resolve("components/settings/settings-tabs-client.tsx"), "utf8");

describe("Settings category order — Team & Data before referral/billing", () => {
  it("directory cards end Communications → Financials → Team → Refer → Billing", () => {
    const titles = [...page.matchAll(/title:\s*"([^"]+)"/g)].map((m) => m[1]!);
    const start = titles.indexOf("Communications & Automation");
    assert.ok(start >= 0);
    const tail = titles.slice(start);
    assert.deepEqual(tail, [
      "Communications & Automation",
      "Financials & Integrations",
      "Team & Data",
      "Refer a Venue",
      "Subscription & Billing",
    ]);
  });

  it("settings tabs place Team before Billing; referral inserts before Billing", () => {
    const labels = [...tabs.matchAll(/label:\s*"([^"]+)"/g)].map((m) => m[1]!);
    const team = labels.indexOf("Team & Data");
    const billing = labels.indexOf("Subscription & Billing");
    const refer = labels.indexOf("Refer a Venue");
    assert.ok(team >= 0 && billing > team);
    assert.ok(refer >= 0);
    // BASE_TABS order: Team then Billing; referral spliced before Billing via slice(0,6)
    assert.match(tabs, /href: "\/settings\/team"/);
    assert.match(tabs, /BASE_TABS\.slice\(0,\s*6\)/);
    assert.match(tabs, /REFERRAL_TAB/);
  });
});
