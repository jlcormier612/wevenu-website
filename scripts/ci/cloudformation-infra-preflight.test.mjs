import assert from "node:assert/strict";
import { evaluateCfnPreflight } from "./cloudformation-infra-preflight.mjs";

const liveUri = "405254329873.dkr.ecr.us-east-1.amazonaws.com/htc-production-venue-app:b2d77a02bcbd4f4372559e319b982c6a797372f5";
const staleUri = "405254329873.dkr.ecr.us-east-1.amazonaws.com/htc-production-venue-app:65d590ecdeadbeef";

{
  const r = evaluateCfnPreflight({
    confirm: "INFRA_PRODUCTION_CHANGE_SET",
    liveInventoryAttached: true,
    liveImages: { VenueAppImage: liveUri },
    proposedParameters: [
      { key: "VenueAppImage", value: liveUri },
      { key: "PricingLaunchV1", value: "true" },
    ],
    changeSetResources: [{ type: "AWS::ECS::Service", action: "Modify" }],
    unauthorizedFlagChanges: [],
  });
  assert.equal(r.ok, true, r.errors.join("; "));
}

{
  const r = evaluateCfnPreflight({
    confirm: "INFRA_PRODUCTION_CHANGE_SET",
    liveInventoryAttached: true,
    liveImages: { VenueAppImage: liveUri },
    proposedParameters: [{ key: "VenueAppImage", usePreviousValue: true, previousValue: staleUri }],
    changeSetResources: [],
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /stale image/);
}

{
  const r = evaluateCfnPreflight({
    confirm: "YES",
    liveInventoryAttached: true,
    proposedParameters: [{ key: "PricingLaunchV1", value: "true" }],
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /INFRA_PRODUCTION_CHANGE_SET/);
}

{
  const r = evaluateCfnPreflight({
    confirm: "INFRA_PRODUCTION_CHANGE_SET",
    liveInventoryAttached: true,
    proposedParameters: [{ key: "PricingLaunchV1", value: "true" }],
    changeSetResources: [{ type: "AWS::ElasticLoadBalancingV2::Listener", action: "Remove" }],
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /ALB/);
}

console.log("cloudformation-infra-preflight.test.mjs: all assertions passed");
