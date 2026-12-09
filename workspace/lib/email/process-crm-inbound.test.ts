/**
 * Workspace CRM inbound reply workflow. File stores only — no Supabase or Resend.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

process.env.HTC_CRM_STORE = "file";
process.env.HTC_ENVIRONMENT = "test";
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.RESEND_API_KEY;

const INBOUND = "inbox@replies.hellotocheers.com";
const SECRET = `whsec_${Buffer.from("r0-inbound-test-secret-key!!").toString("base64")}`;
const REL_ID = "rel_crm_inbound_fixture";
const OTHER_ID = "rel_crm_inbound_other";

let dataDir = "";

function relationship(id: string) {
  const now = new Date().toISOString();
  return {
    id,
    venue: { name: "CRM Inbound Fixture", city: "Test", state: "PA" },
    owner: {
      id: `c_${id}`,
      firstName: "Pat",
      lastName: "Fixture",
      email: "pat.fixture@example.com",
    },
    status: "inquiry" as const,
    health: "good" as const,
    crmRole: "disposable" as const,
    assignedTeamMemberId: "tm_test",
    planId: "gather" as const,
    planName: "Gather",
    foundingMember: false,
    welcomeBackRequested: false,
    welcomeBackVerified: "none" as const,
    onboardingType: "launch_yourself" as const,
    currentStageLabel: "Inquiry",
    lastContactAt: now,
    createdAt: now,
    updatedAt: now,
    supportOpenCount: 0,
    salesStage: "personal_send" as const,
  };
}

function eventBody(opts: { to: string; emailId?: string; subject?: string }) {
  return JSON.stringify({
    type: "email.received",
    created_at: "2026-12-09T12:00:00.000Z",
    data: {
      email_id: opts.emailId ?? "email_received_1",
      from: "Pat Fixture <pat.fixture@example.com>",
      to: [opts.to],
      subject: opts.subject ?? "Re: Hello from Hello to Cheers",
      received_for: [opts.to],
    },
  });
}

function headerBag(init: Record<string, string>) {
  const map = new Map(Object.entries(init).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    get(name: string) {
      return map.get(name.toLowerCase()) ?? null;
    },
  };
}

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), "htc-crm-inbound-"));
  process.env.HTC_CRM_STORE = "file";
  process.env.RELATIONSHIPS_DATA_PATH = path.join(dataDir, "crm");
  process.env.WORKSPACE_DATA_PATH = path.join(dataDir, "program3");
  process.env.RESEND_INBOUND_ADDRESS = INBOUND;
});

after(async () => {
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

describe("workspace CRM inbound email", () => {
  it("rejects an invalid signature and does not retrieve the email", async () => {
    const { processCrmInboundEmail } = await import("./process-crm-inbound.ts");
    let retrieved = 0;
    const result = await processCrmInboundEmail({
      rawBody: eventBody({ to: `relationship+${REL_ID}@replies.hellotocheers.com` }),
      headers: headerBag({ "svix-id": "msg_bad", "svix-timestamp": "1", "svix-signature": "v1,bad" }),
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve: async () => {
        retrieved += 1;
        return { ok: true, content: { text: "no", html: "", headers: {} } };
      },
    });
    assert.equal(result.status, 401);
    assert.equal(retrieved, 0);
  });

  it("records the retrieved body, moves to Responded, stops the sequence, and ignores a duplicate", async () => {
    const { withLiveStore, loadLiveStore } = await import("@shared/relationships");
    const { signInboundWebhookForTest } = await import("./inbound-webhook-auth.ts");
    const { processCrmInboundEmail } = await import("./process-crm-inbound.ts");
    const { getSequenceEnrollmentsSync, upsertSequenceEnrollment } = await import(
      "../program3/store.ts"
    );

    await withLiveStore((store) => {
      store.relationships = [relationship(REL_ID), relationship(OTHER_ID)];
      store.timelineEvents = [];
      store.communications = [];
      store.notifications = [];
      return null;
    });
    const now = new Date().toISOString();
    await upsertSequenceEnrollment({
      id: "sen_crm_inbound",
      sequenceId: "seq_crm_inbound",
      sequenceName: "Fixture sequence",
      relationshipId: REL_ID,
      status: "active",
      currentStepIndex: 0,
      steps: [],
      timezone: "America/New_York",
      enrolledAt: now,
      updatedAt: now,
    });

    const rawBody = eventBody({
      to: `relationship+${REL_ID}@replies.hellotocheers.com`,
      emailId: "email_received_1",
    });
    const signed = signInboundWebhookForTest(rawBody, SECRET);
    const headers = headerBag({
      "svix-id": signed.id,
      "svix-timestamp": signed.timestamp,
      "svix-signature": signed.signature,
    });
    let exitAttempts = 0;
    const retrieve = async () => ({
      ok: true as const,
      content: {
        text: "Yes, Thursday works for a walkthrough.",
        html: "<p>Yes, Thursday works for a walkthrough.</p>",
        headers: {},
      },
    });

    const firstExit = async () => {
      exitAttempts += 1;
      throw new Error("sequence store busy");
    };
    const failed = await processCrmInboundEmail({
      rawBody,
      headers,
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve,
      exitSequences: firstExit,
    });
    assert.equal(failed.status, 500);

    const storedAfterFailure = await loadLiveStore();
    const repliesAfterFailure = storedAfterFailure.timelineEvents.filter(
      (event) => event.type === "email_received" && event.meta?.resend_email_id === "email_received_1",
    );
    assert.equal(repliesAfterFailure.length, 1);
    assert.match(repliesAfterFailure[0].body ?? "", /Thursday works/);
    assert.equal(
      storedAfterFailure.relationships.find((row) => row.id === REL_ID)?.salesStage,
      "responded",
    );
    assert.equal(getSequenceEnrollmentsSync({ relationshipId: REL_ID })[0]?.status, "active");

    const succeeded = await processCrmInboundEmail({
      rawBody,
      headers,
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve,
    });
    assert.equal(succeeded.status, 200);
    assert.equal(succeeded.body.duplicate, true);
    assert.equal(succeeded.body.matched, true);

    const stored = await loadLiveStore();
    const replies = stored.timelineEvents.filter(
      (event) => event.type === "email_received" && event.meta?.resend_email_id === "email_received_1",
    );
    const stageEvents = stored.timelineEvents.filter(
      (event) => event.relationshipId === REL_ID && event.meta?.trigger === "inbound_reply",
    );
    assert.equal(replies.length, 1);
    assert.equal(stageEvents.length, 1);
    assert.equal(stored.communications.filter((row) => row.relationshipId === REL_ID && row.direction === "inbound").length, 1);
    assert.equal(stored.relationships.find((row) => row.id === REL_ID)?.salesStage, "responded");
    assert.equal(stored.relationships.find((row) => row.id === OTHER_ID)?.salesStage, "personal_send");
    assert.equal(getSequenceEnrollmentsSync({ relationshipId: REL_ID })[0]?.status, "exited");
    assert.equal(getSequenceEnrollmentsSync({ relationshipId: REL_ID })[0]?.exitReason, "exited_reply");
    assert.equal(exitAttempts, 1);

    const third = await processCrmInboundEmail({
      rawBody,
      headers,
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve,
    });
    assert.equal(third.status, 200);
    assert.equal(third.body.duplicate, true);
    const afterThird = await loadLiveStore();
    assert.equal(
      afterThird.timelineEvents.filter((event) => event.meta?.resend_email_id === "email_received_1").length,
      1,
    );
    assert.equal(getSequenceEnrollmentsSync({ relationshipId: REL_ID })[0]?.status, "exited");
  });

  it("does not update another relationship for an unknown reply address", async () => {
    const { loadLiveStore } = await import("@shared/relationships");
    const { signInboundWebhookForTest } = await import("./inbound-webhook-auth.ts");
    const { processCrmInboundEmail } = await import("./process-crm-inbound.ts");
    const rawBody = eventBody({
      to: "relationship+rel_does_not_exist@replies.hellotocheers.com",
      emailId: "email_unknown",
    });
    const signed = signInboundWebhookForTest(rawBody, SECRET);
    let retrieved = 0;
    const result = await processCrmInboundEmail({
      rawBody,
      headers: headerBag({
        "svix-id": signed.id,
        "svix-timestamp": signed.timestamp,
        "svix-signature": signed.signature,
      }),
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve: async () => {
        retrieved += 1;
        return { ok: true, content: { text: "should not record", html: "", headers: {} } };
      },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.matched, false);
    assert.equal(retrieved, 0);
    const stored = await loadLiveStore();
    assert.equal(stored.relationships.find((row) => row.id === OTHER_ID)?.salesStage, "personal_send");
    assert.equal(stored.communications.some((row) => row.body.includes("should not record")), false);
  });

  it("returns 503 when Resend retrieval fails and leaves the relationship unchanged", async () => {
    const { loadLiveStore } = await import("@shared/relationships");
    const { signInboundWebhookForTest } = await import("./inbound-webhook-auth.ts");
    const { processCrmInboundEmail } = await import("./process-crm-inbound.ts");
    const rawBody = eventBody({
      to: `relationship+${REL_ID}@replies.hellotocheers.com`,
      emailId: "email_retry",
    });
    const signed = signInboundWebhookForTest(rawBody, SECRET);
    const before = await loadLiveStore();
    const replyCount = before.timelineEvents.filter((event) => event.type === "email_received").length;
    const result = await processCrmInboundEmail({
      rawBody,
      headers: headerBag({
        "svix-id": signed.id,
        "svix-timestamp": signed.timestamp,
        "svix-signature": signed.signature,
      }),
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve: async () => ({ ok: false, retryable: true, status: 503 }),
    });
    assert.equal(result.status, 503);
    const after = await loadLiveStore();
    assert.equal(after.timelineEvents.filter((event) => event.type === "email_received").length, replyCount);
  });

  it("does not record a Production-domain reply on the Sandbox inbound address", async () => {
    const { loadLiveStore } = await import("@shared/relationships");
    const { signInboundWebhookForTest } = await import("./inbound-webhook-auth.ts");
    const { processCrmInboundEmail } = await import("./process-crm-inbound.ts");
    const rawBody = eventBody({
      to: `relationship+${REL_ID}@replies.prod.hellotocheers.com`,
      emailId: "email_prod",
    });
    const signed = signInboundWebhookForTest(rawBody, SECRET);
    let retrieved = 0;
    const result = await processCrmInboundEmail({
      rawBody,
      headers: headerBag({
        "svix-id": signed.id,
        "svix-timestamp": signed.timestamp,
        "svix-signature": signed.signature,
      }),
      secret: SECRET,
      inboundAddress: INBOUND,
      retrieve: async () => {
        retrieved += 1;
        return { ok: true, content: { text: "prod", html: "", headers: {} } };
      },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.skipped, "wrong_inbound_domain");
    assert.equal(retrieved, 0);
    const stored = await loadLiveStore();
    assert.equal(stored.timelineEvents.some((event) => event.meta?.resend_email_id === "email_prod"), false);
  });

  it("warms the durable CRM store before treating a relationship address as unknown", () => {
    const source = readFileSync(new URL("./process-crm-inbound.ts", import.meta.url), "utf8");
    const warmAt = source.indexOf("await warmLiveStore()");
    const lookupAt = source.indexOf("if (subId && !getRelationship(subId))");
    assert.ok(warmAt > 0);
    assert.ok(lookupAt > warmAt);
  });
});
