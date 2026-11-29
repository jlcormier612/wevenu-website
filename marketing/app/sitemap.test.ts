import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";

import sitemap from "./sitemap";
import robots from "./robots";

describe("marketing SEO routes", () => {
  const keys = ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_MARKETING_URL", "HTC_ENVIRONMENT"] as const;
  const prior: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of keys) prior[k] = process.env[k];
    process.env.NEXT_PUBLIC_SITE_URL = "https://hellotocheers.com";
    delete process.env.HTC_ENVIRONMENT;
  });

  afterEach(() => {
    for (const k of keys) {
      if (prior[k] === undefined) delete process.env[k];
      else process.env[k] = prior[k];
    }
  });

  it("sitemap lists public marketing pages only", () => {
    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    assert.ok(urls.some((u) => u.endsWith("hellotocheers.com") || u.includes("hellotocheers.com/")));
    assert.ok(urls.some((u) => u.endsWith("/pricing")));
    assert.ok(urls.some((u) => u.endsWith("/contact")));
    assert.ok(urls.some((u) => u.endsWith("/support")));
    assert.ok(!urls.some((u) => u.includes("/api/")));
    assert.ok(!urls.some((u) => u.includes("/custom-offer/")));
    assert.ok(!urls.some((u) => u.includes("showroom-preview")));
    // Redirect-only URLs must not appear as canonical sitemap entries.
    assert.ok(!urls.some((u) => /\/about\/?$/.test(u)));
    assert.ok(!urls.some((u) => u.includes("/our-first-friends")));
    assert.ok(!urls.some((u) => u.includes("sandbox.hellotocheers.com")));
  });

  it("robots allows public site and points at sitemap", () => {
    const r = robots();
    assert.equal(typeof r.sitemap, "string");
    assert.match(String(r.sitemap), /sitemap\.xml$/);
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    assert.ok(rules);
    const disallow = rules.disallow;
    const list = Array.isArray(disallow) ? disallow : [disallow];
    assert.ok(list.some((d) => String(d).includes("/api/")));
    assert.ok(list.some((d) => String(d).includes("/custom-offer/")));
  });

  it("Sandbox omits sitemap entries and Host; keeps Allow for noindex observation", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://sandbox.hellotocheers.com";
    assert.deepEqual(sitemap(), []);
    const r = robots();
    assert.equal(r.sitemap, undefined);
    assert.equal(r.host, undefined);
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    assert.ok(rules);
    assert.equal(rules.allow, "/");
  });
});
