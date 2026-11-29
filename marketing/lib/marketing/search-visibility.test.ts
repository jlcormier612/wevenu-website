import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";

import {
  isMarketingSearchNonPublic,
  marketingPublicCanonicalBase,
} from "./search-visibility";

describe("marketing search visibility", () => {
  const keys = [
    "NEXT_PUBLIC_SITE_URL",
    "NEXT_PUBLIC_MARKETING_URL",
    "HTC_ENVIRONMENT",
    "EnvironmentName",
  ] as const;
  const prior: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of keys) prior[k] = process.env[k];
  });

  afterEach(() => {
    for (const k of keys) {
      if (prior[k] === undefined) delete process.env[k];
      else process.env[k] = prior[k];
    }
  });

  it("Production apex is public/searchable", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://hellotocheers.com";
    delete process.env.HTC_ENVIRONMENT;
    delete process.env.EnvironmentName;
    assert.equal(isMarketingSearchNonPublic(), false);
    assert.equal(marketingPublicCanonicalBase(), "https://hellotocheers.com");
  });

  it("Sandbox SITE_URL is non-public", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://sandbox.hellotocheers.com";
    delete process.env.HTC_ENVIRONMENT;
    assert.equal(isMarketingSearchNonPublic(), true);
    assert.equal(marketingPublicCanonicalBase(), "https://hellotocheers.com");
  });

  it("HTC_ENVIRONMENT=sandbox forces non-public even if SITE_URL looks production", () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://hellotocheers.com";
    process.env.HTC_ENVIRONMENT = "sandbox";
    assert.equal(isMarketingSearchNonPublic(), true);
  });
});
