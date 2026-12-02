import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  classifyRequestTraffic,
  formatSlowRequestLog,
  sanitizeApplicationPath,
  shouldLogSlowRequest,
} from "./slow-request";

describe("sanitizeApplicationPath", () => {
  it("strips query and hash", () => {
    assert.equal(sanitizeApplicationPath("/library/inventory?token=secret&x=1#frag"), "/library/inventory");
  });

  it("accepts absolute URLs and keeps pathname only", () => {
    assert.equal(
      sanitizeApplicationPath("https://app.hellotocheers.com/api/digest?foo=bar"),
      "/api/digest",
    );
  });
});

describe("classifyRequestTraffic", () => {
  it("classifies known scheduler paths", () => {
    assert.equal(
      classifyRequestTraffic({ path: "/api/communication/scheduled/process", authorizationHeader: null }),
      "scheduler",
    );
  });

  it("classifies cron bearer without logging it", () => {
    assert.equal(
      classifyRequestTraffic({
        path: "/api/health",
        authorizationHeader: "Bearer cron-secret",
        cronSecret: "cron-secret",
      }),
      "scheduler",
    );
  });

  it("classifies ordinary traffic as interactive", () => {
    assert.equal(
      classifyRequestTraffic({ path: "/library/inventory", authorizationHeader: null, cronSecret: "x" }),
      "interactive",
    );
  });
});

describe("shouldLogSlowRequest + format", () => {
  it("logs only at threshold", () => {
    assert.equal(shouldLogSlowRequest(1999), false);
    assert.equal(shouldLogSlowRequest(2000), true);
  });

  it("formats without secrets", () => {
    const line = formatSlowRequestLog({
      durationMs: 4217.2,
      path: "/events/abc?access_token=nope",
      statusCode: 200,
      trafficClass: "interactive",
    });
    assert.equal(line, "slow_request ms=4217 path=/events/abc status=200 class=interactive");
    assert.equal(line.includes("access_token"), false);
  });
});
