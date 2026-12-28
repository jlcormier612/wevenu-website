/**
 * Runs the three real billing job routes against a recorded Stripe client.
 * A canceled, disabled, or message-blocked venue must never reach Stripe, and
 * its billing records must not change.
 */
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";
import { dirname } from "node:path";
import { before, beforeEach, describe, it, mock } from "node:test";

type Row = Record<string, unknown>;

const CLOSED = ["venue-canceled", "venue-disabled", "venue-blocked"];
const OPEN = "venue-open";
const FUTURE = "2099-01-01T00:00:00.000Z";
const PAST = "2026-01-01T00:00:00.000Z";

const stripeCalls: { method: string; args: string }[] = [];
let blockLookupFails = false;
/** Stripe refuses every call that mentions this. */
let stripeFailsFor: string | null = null;

function venue(id: string, overrides: Row = {}): Row {
  return {
    id,
    name: id,
    saas_plan_key: "starter",
    saas_subscription_status: "active",
    saas_stripe_subscription_id: `sub_${id}`,
    saas_stripe_customer_id: `cus_${id}`,
    access_disabled: false,
    account_status: "active",
    ...overrides,
  };
}

const tables: Record<string, Row[]> = {
  venues: [
    venue("venue-canceled", { saas_subscription_status: "canceled" }),
    venue("venue-disabled", { access_disabled: true, account_status: "suspended" }),
    venue("venue-blocked"),
    venue(OPEN),
  ],
  venue_message_blocks: [
    { venue_id: "venue-blocked", active: true },
    { venue_id: OPEN, active: false },
  ],
};

function query(table: string) {
  const filters: [string, unknown][] = [];
  const result = () => {
    if (table === "venue_message_blocks" && blockLookupFails) {
      return { data: null, error: { message: "block table unavailable" } };
    }
    const data = (tables[table] ?? []).filter((row) =>
      filters.every(([key, value]) => row[key] === value),
    );
    return { data, error: null };
  };
  const api = {
    select: () => api,
    not: () => api,
    in: () => api,
    order: () => api,
    range: () => api,
    eq(key: string, value: unknown) {
      filters.push([key, value]);
      return api;
    },
    async maybeSingle() {
      const { data, error } = result();
      return { data: data?.[0] ?? null, error };
    },
    then(resolve: (value: unknown) => unknown) {
      return Promise.resolve(result()).then(resolve);
    },
  };
  return api;
}

function recorder(path: string[] = []): unknown {
  return new Proxy(function () {}, {
    get: (_target, key) =>
      key === "then" ? undefined : recorder([...path, String(key)]),
    apply: (_target, _this, args) => {
      stripeCalls.push({ method: path.join("."), args: JSON.stringify(args) });
      if (stripeFailsFor && JSON.stringify(args).includes(stripeFailsFor)) {
        return Promise.reject(new Error("Stripe is down for this venue"));
      }
      if (path[0] === "prices") {
        return Promise.resolve({ id: "price_fixture", data: [] });
      }
      if (path[0] === "subscriptions") {
        return Promise.resolve({
          id: args[0],
          status: "active",
          schedule: null,
          discounts: [],
          items: { data: [{ id: "si_fixture", price: { id: "price_fixture" } }] },
        });
      }
      return Promise.reject(new Error("recorded, not sent"));
    },
  });
}

// Next supplies "server-only" at build time; it is not an installed package.
// Point the name at Next's copy, already loaded as an empty module.
const require = createRequire(import.meta.url);
const serverOnly = require.resolve("next/dist/compiled/server-only");
process.env.NODE_PATH = dirname(dirname(serverOnly));
(Module as unknown as { _initPaths: () => void })._initPaths();
require.cache[serverOnly] = Object.assign(new Module(serverOnly), {
  filename: serverOnly,
  loaded: true,
});
mock.module("@/integrations/supabase/admin", {
  namedExports: { createAdminClient: () => ({ from: query }) },
});
mock.module("@/lib/env", { namedExports: { isSupabaseConfigured: true } });
mock.module("stripe", {
  defaultExport: function Stripe() {
    return recorder();
  },
});

Object.assign(process.env, {
  CRON_SECRET: "cron-fixture",
  HTC_SAAS_STRIPE_SECRET_KEY: "sk_test_fixture",
  PRICING_FOUNDER_V1: "true",
  REFERRAL_PROGRAM_V1: "true",
  REFERRAL_REWARD_ISSUE: "true",
  TIER_UPGRADE_SEND_NOTICE: "true",
  TIER_UPGRADE_APPLY_STRIPE: "true",
  STRIPE_SAAS_PRODUCT_ID: "prod_test",
  STRIPE_PRICE_GATHER_199: "price_gather",
  STRIPE_PRICE_GROWING: "price_celebrate",
  STRIPE_PRICE_PROFESSIONAL: "price_flourish",
});
delete process.env.ALLOW_LIVE_STRIPE_TIER_UPGRADE;
// Never a real database, even when the shell has one configured.
process.env.PRICING_FOUNDER_STORE = "memory";
process.env.PRICING_TIER_UPGRADE_STORE = "memory";
process.env.REFERRAL_STORE = "memory";
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_URL;

type Route = { GET: (request: Request) => Promise<Response> };
type PostRoute = { POST: (request: Request) => Promise<Response> };
let founder: Route;
let tiers: Route;
let referrals: Route;
let pricing: typeof import("@shared/pricing");
let founderAccess: typeof import("@shared/pricing/founder-store-access");
let referralAccess: typeof import("@shared/pricing/referral-store-access");

before(async () => {
  pricing = await import("@shared/pricing");
  founderAccess = await import("@shared/pricing/founder-store-access");
  referralAccess = await import("@shared/pricing/referral-store-access");
  founder = await import("@/app/api/internal/pricing/founder-arrangements/process/route");
  tiers = await import("@/app/api/internal/pricing/tier-upgrades/process/route");
  referrals = await import("@/app/api/internal/pricing/referrals/process/route");
});

beforeEach(() => {
  stripeCalls.length = 0;
  blockLookupFails = false;
  stripeFailsFor = null;
  process.env.HTC_SAAS_STRIPE_SECRET_KEY = "sk_test_fixture";
});

async function run(route: Route) {
  const response = await route.GET(
    new Request("https://app.example.test/job", {
      headers: { authorization: "Bearer cron-fixture" },
    }),
  );
  return { status: response.status, body: (await response.json()) as Row };
}

function assertNoClosedVenueInStripe() {
  for (const id of CLOSED) {
    const hits = stripeCalls.filter((call) => call.args.includes(id));
    assert.deepEqual(hits, [], `${id} reached Stripe`);
  }
}

describe("tier upgrade job", () => {
  it("looks up only the open venue, and reports why the others were skipped", async () => {
    const { status, body } = await run(tiers);
    assert.equal(status, 200);
    assertNoClosedVenueInStripe();
    assert.ok(stripeCalls.some((call) => call.args.includes(`sub_${OPEN}`)));
    assert.deepEqual(body.skippedVenues, [
      { venueId: "venue-canceled", reason: "subscription_canceled" },
      { venueId: "venue-disabled", reason: "venue_disabled" },
      { venueId: "venue-blocked", reason: "venue_message_blocked" },
    ]);
  });

  it("skips a venue whose state cannot be read", async () => {
    blockLookupFails = true;
    const { body } = await run(tiers);
    assert.deepEqual(stripeCalls, []);
    assert.equal((body.skippedVenues as Row[]).length, 4);
  });
});

describe("founder arrangement job", () => {
  it("leaves due arrangements on closed venues exactly as they were", async () => {
    const store = founderAccess.getFounderArrangementStore();
    const seeded = new Map<string, string[]>();
    for (const venueId of [...CLOSED, OPEN]) {
      const base = {
        venueId,
        stripeSubscriptionId: `sub_${venueId}`,
        kind: "fixed_rate" as const,
        fixedRateCents: 14900,
        effectiveAt: PAST,
        reason: "fixture",
      };
      const starting = await store.createArrangement({
        ...base, expiresAt: FUTURE, idempotencyKey: `${venueId}-start`, status: "scheduled",
      });
      const ending = await store.createArrangement({
        ...base, expiresAt: PAST, idempotencyKey: `${venueId}-end`, status: "active",
      });
      seeded.set(venueId, [starting.id, ending.id]);
    }

    const { status, body } = await run(founder);
    assert.equal(status, 200);
    assertNoClosedVenueInStripe();
    assert.ok(stripeCalls.some((call) => call.args.includes(`sub_${OPEN}`)));
    assert.equal(body.skipped, 6);
    for (const id of CLOSED) {
      const [starting, ending] = seeded.get(id)!;
      assert.equal((await store.getArrangement(starting))?.status, "scheduled");
      assert.equal((await store.getArrangement(ending))?.status, "active");
    }
    const [, openEnding] = seeded.get(OPEN)!;
    assert.equal((await store.getArrangement(openEnding))?.status, "expired");
  });
});

describe("founder arrangement job when Stripe fails", () => {
  it("records the failure on that venue and still runs the next one", async (t) => {
    tables.venues.push(venue("venue-open-2"), venue("venue-open-3"));
    t.after(() => tables.venues.splice(-2));
    const store = founderAccess.getFounderArrangementStore();
    const add = (venueId: string, key: string, effectiveAt: string) =>
      store.createArrangement({
        venueId,
        stripeSubscriptionId: `sub_${venueId}`,
        kind: "fixed_rate" as const,
        fixedRateCents: 14900,
        effectiveAt,
        expiresAt: FUTURE,
        reason: "fixture",
        idempotencyKey: key,
        status: "scheduled",
      });
    const failing = await add("venue-open-2", "fail-first", PAST);
    const next = await add("venue-open-3", "runs-after", "2026-01-02T00:00:00.000Z");
    stripeFailsFor = failing.id;

    const { status, body } = await run(founder);
    assert.equal(status, 200);
    const errors = body.errors as Row[];
    assert.deepEqual(errors.map((e) => e.arrangementId), [failing.id]);
    const failed = await store.getArrangement(failing.id);
    assert.equal(failed?.reconciliationStatus, "failed");
    assert.match(String(failed?.lastReconcileError), /Stripe is down/);
    assert.equal((await store.getArrangement(next.id))?.status, "active");
    assert.ok(stripeCalls.some((call) => call.args.includes("sub_venue-open-3")));
  });
});

describe("manual billing tools", () => {
  const post = async (route: PostRoute, body: Row) => {
    const response = await route.POST(
      new Request("https://app.example.test/tool", {
        method: "POST",
        headers: { authorization: "Bearer cron-fixture", "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: (await response.json()) as Row };
  };

  it("refuse a closed venue before Stripe is called", async () => {
    const root = "@/app/api/internal/pricing";
    const notice = (await import(`${root}/tier-upgrades/notice/route`)) as PostRoute;
    const apply = (await import(`${root}/tier-upgrades/apply/route`)) as PostRoute;
    const release = (await import(`${root}/tier-upgrades/release/route`)) as PostRoute;
    const deals = (await import(`${root}/founder-arrangements/route`)) as PostRoute;
    for (const venueId of CLOSED) {
      for (const [route, body] of [
        [notice, { venueId }],
        [apply, { venueId }],
        [release, { venueId, upgradeId: "u" }],
        [deals, { venueId, action: "create" }],
        [deals, { venueId, action: "reconcile" }],
        [deals, { venueId, action: "end", arrangementId: "a", endReason: "r" }],
      ] as [PostRoute, Row][]) {
        const { status, body: answer } = await post(route, body);
        assert.equal(status, 409, `${venueId} ${JSON.stringify(body)}`);
        assert.match(String(answer.error), /No billing change or notice was made/);
      }
    }
    assert.deepEqual(stripeCalls, []);
  });

  it("evaluate skips closed venues and still looks up the open one", async () => {
    const evaluate = (await import(
      "@/app/api/internal/pricing/tier-upgrades/evaluate/route"
    )) as PostRoute;
    const { status, body } = await post(evaluate, {});
    assert.equal(status, 200);
    assertNoClosedVenueInStripe();
    assert.equal((body.skippedVenues as Row[]).length, 3);
    assert.ok(stripeCalls.some((call) => call.args.includes(`sub_${OPEN}`)));
  });

  it("issuing a referral credit refuses a closed venue", async () => {
    const tool = (await import("@/app/api/internal/pricing/referrals/route")) as PostRoute;
    const store = referralAccess.getReferralStore();
    const reward = await store.createReward({
      referralId: "ref-manual",
      attributionId: "attr-manual",
      referringVenueId: "venue-disabled",
      referringStripeSubscriptionId: "sub_venue-disabled",
      referringStripeCustomerId: "cus_venue-disabled",
      referredVenueId: "venue-new",
      rewardAmountCents: 19900,
      currency: "usd",
      valuationAt: PAST,
      valuationSnapshot: {},
      status: "approved",
    } as Parameters<typeof store.createReward>[0]);
    const { status } = await post(tool, { action: "issue_reward", rewardId: reward.id });
    assert.equal(status, 409);
    assert.equal((await store.getReward(reward.id))?.status, "approved");
    assert.deepEqual(stripeCalls, []);
    await store.updateReward(reward.id, { status: "voided" });
  });

  it("opening a closed venue's deals does not read its Stripe record", async () => {
    const deals = (await import(
      "@/app/api/internal/pricing/founder-arrangements/route"
    )) as Route;
    const response = await deals.GET(
      new Request("https://app.example.test/tool?venueId=venue-blocked", {
        headers: { authorization: "Bearer cron-fixture" },
      }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(stripeCalls, []);
  });
});

describe("referral job", () => {
  it("does not credit or look up a closed referring venue", async () => {
    const store = referralAccess.getReferralStore();
    const rewards = new Map<string, string>();
    for (const referringVenueId of [...CLOSED, OPEN]) {
      const reward = await store.createReward({
        referralId: `ref-${referringVenueId}`,
        attributionId: `attr-${referringVenueId}`,
        referringVenueId,
        referringStripeSubscriptionId: `sub_${referringVenueId}`,
        referringStripeCustomerId: `cus_${referringVenueId}`,
        referredVenueId: "venue-new",
        qualifyingInvoiceId: "in_1",
        eligibilityAt: PAST,
        rewardAmountCents: 19900,
        currency: "usd",
        valuationAt: PAST,
        valuationPlanKey: "starter",
        valuationListAmountCents: 19900,
        valuationSource: "list",
        valuationSnapshot: {},
        status: "approved",
      } as Parameters<typeof store.createReward>[0]);
      rewards.set(referringVenueId, reward.id);
    }

    const { status, body } = await run(referrals);
    assert.equal(status, 200);
    assertNoClosedVenueInStripe();
    assert.ok(stripeCalls.some((call) => call.args.includes(`cus_${OPEN}`)));
    assert.equal(body.skippedVenues, 3);
    for (const id of CLOSED) {
      assert.equal((await store.getReward(rewards.get(id)!))?.status, "approved");
    }
  });

  it("reports each reward Stripe refused, and keeps going after the first", async () => {
    const store = referralAccess.getReferralStore();
    const ids: string[] = [];
    for (const n of [1, 2]) {
      const reward = await store.createReward({
        referralId: `ref-refused-${n}`,
        attributionId: `attr-refused-${n}`,
        referringVenueId: OPEN,
        referringStripeSubscriptionId: `sub_refused_${n}`,
        referringStripeCustomerId: `cus_refused_${n}`,
        referredVenueId: "venue-new",
        rewardAmountCents: 19900,
        currency: "usd",
        valuationAt: PAST,
        valuationSnapshot: {},
        status: "approved",
      } as Parameters<typeof store.createReward>[0]);
      ids.push(reward.id);
    }
    stripeFailsFor = "cus_refused_1";
    const { status, body } = await run(referrals);
    assert.equal(status, 200);
    assert.equal(body.ok, false);
    const mine = (body.errors as string[]).filter((e) => ids.some((id) => e.includes(id)));
    // The Stripe double accepts nothing, so the second reward is refused too.
    assert.equal(mine.length, 2);
    assert.ok(mine.includes(`issue:${ids[0]}:Stripe is down for this venue`));
    assert.equal((await store.getReward(ids[0]))?.status, "failed");
    assert.ok(stripeCalls.some((call) => call.args.includes("cus_refused_2")));
  });
});

describe("live Stripe key refusal", () => {
  it("returns 503 from all three jobs and never calls Stripe", async () => {
    process.env.HTC_SAAS_STRIPE_SECRET_KEY = "sk_live_fixture";
    assert.equal(pricing.resolveSaasStripeSecretKey(), "sk_live_fixture");
    for (const route of [founder, tiers, referrals]) {
      const { status, body } = await run(route);
      assert.equal(status, 503);
      assert.match(String(body.error), /Refusing non-test Stripe key/);
    }
    assert.deepEqual(stripeCalls, []);
  });
});
