import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(path, "utf8");
const venueBuild = read(".github/workflows/build-production-venue-image.yml");
const build = read(".github/workflows/build-production-scheduler-image.yml");
const deploy = read(".github/workflows/deploy-production-scheduler-only.yml");

describe("Production release setup", () => {
  it("the venue build includes the live Stripe publishable key", () => {
    assert.match(venueBuild, /--build-arg "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=\$\{\{ vars\.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY \}\}"/);
    assert.match(venueBuild, /pk_live_\*\) ;;/);
    assert.match(read("Dockerfile"), /ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY/);
    assert.doesNotMatch(venueBuild, /pk_live_[A-Za-z0-9]{10}/);
  });

  it("the scheduler build only builds", () => {
    assert.match(build, /BUILD_PRODUCTION_SCHEDULER_IMAGE/);
    assert.match(build, /Dockerfile\.scheduler/);
    assert.match(build, /htc-production-scheduler:/);
    assert.match(build, /NO ECS UPDATE/);
    assert.doesNotMatch(build, /aws ecs update-service|aws ecs register-task-definition|aws cloudformation/);
  });

  it("the scheduler deploy rolls only the approved scheduler image", () => {
    assert.match(deploy, /DEPLOY_PRODUCTION_SCHEDULER_ONLY/);
    assert.match(deploy, /expected_digest/);
    assert.match(deploy, /rollback_digest/);
    assert.match(deploy, /migrations must be 'none'/);
    assert.match(deploy, /--service scheduler/);
    assert.match(read("scripts/ci/build-venue-preflight-input.py"), /"scheduler": "htc-production-scheduler"/);
    assert.equal((deploy.match(/aws ecs update-service/g) ?? []).length, 1);
    assert.match(deploy, /--service htc-production-scheduler/);
    assert.doesNotMatch(deploy, /docker build|docker push|aws cloudformation|db push/);
    assert.match(deploy, /htc-production-venue-app htc-production-marketing htc-production-workspace/);
    assert.ok(deploy.indexOf("Require every scheduled job") < deploy.indexOf("aws ecs update-service"));
  });
});
