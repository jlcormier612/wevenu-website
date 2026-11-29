import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";

import { appHostIsSandbox, isAppHostSearchNonPublic } from "./app-host";

describe("app host search visibility", () => {
  const keys = ["NEXT_PUBLIC_APP_URL", "HTC_ENVIRONMENT", "EnvironmentName"] as const;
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

  it("Sandbox app URL is non-public and sandbox", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://app.sandbox.hellotocheers.com";
    delete process.env.HTC_ENVIRONMENT;
    assert.equal(isAppHostSearchNonPublic(), true);
    assert.equal(appHostIsSandbox(), true);
  });

  it("Production app URL is still non-public (not a marketing index target)", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://app.hellotocheers.com";
    delete process.env.HTC_ENVIRONMENT;
    assert.equal(isAppHostSearchNonPublic(), true);
    assert.equal(appHostIsSandbox(), false);
  });
});
