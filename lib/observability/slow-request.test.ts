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

  it("redacts token-like path segments", () => {
    assert.equal(
      sanitizeApplicationPath(
        "/order/2ee671f0355775c4203765dd36514fd692fdb7cca05626451fc22c497d9d3aaa",
      ),
      "/order/:redacted",
    );
  });

  it("redacts UUID path segments", () => {
    assert.equal(
      sanitizeApplicationPath("/events/8d48aed4-ebe4-4f64-9f6a-5e4fda46342f/day-sheet"),
      "/events/:redacted/day-sheet",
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

  it("formats without secrets in query or path", () => {
    const line = formatSlowRequestLog({
      durationMs: 4217.2,
      path: "/order/2ee671f0355775c4203765dd36514fd692fdb7cca05626451fc22c497d9d3aaa?access_token=nope",
      statusCode: 200,
      trafficClass: "interactive",
    });
    assert.equal(line, "slow_request ms=4217 path=/order/:redacted status=200 class=interactive");
    assert.equal(line.includes("access_token"), false);
    assert.equal(line.includes("2ee671f0"), false);
  });
});
