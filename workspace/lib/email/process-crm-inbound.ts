/**
 * Workspace CRM inbound email.received handler.
 *
 * Resend's webhook is metadata only. This loads the body with the same
 * receiving API the venue Inbox uses, then records the reply on the
 * relationship named by relationship+{id}@this environment's domain.
 */

import { randomUUID } from "node:crypto";

import { inboundEventTargetsEnvironment } from "@shared/email/inbound-env-guard";
import {
  deriveSalesStage,
  extractRelationshipIdFromAddresses,
  matchRelationshipForInboundReply,
  parseFromEmail,
  promoteSalesStage,
  recordInboundEmailReply,
  warmLiveStore,
  type InboundEmailPayload,
  type InboundMatchMethod,
  type SalesStage,
} from "@shared/relationships";
import {
  retrieveReceivedEmail,
  type ReceivedEmailRetrieval,
} from "@shared/email/resend-receiving";

import { authorizeInboundWebhook, type SvixHeaderSource } from "@/lib/email/inbound-webhook-auth";
import { getRelationship } from "@/lib/data/store";
import {
  appendLocalCommunication,
  appendLocalTimeline,
  appendRelationshipPatch,
  ensureProgram3Data,
  getLocalTimelineSync,
} from "@/lib/program3/store";
import { exitActiveEnrollmentsForRelationship } from "@/lib/program3/sequence-engine";

type ResendReceivedEvent = {
  type: "email.received";
  data: {
    email_id: string;
    from?: string;
    to?: string[];
    cc?: string[];
    bcc?: string[];
    subject?: string;
    message_id?: string;
    received_for?: string[];
  };
};

export type CrmInboundResponse = {
  status: number;
  body: Record<string, unknown>;
};

function newId(prefix: string) {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function isResendReceivedEvent(value: unknown): value is ResendReceivedEvent {
  if (!isRecord(value) || value.type !== "email.received" || !isRecord(value.data)) return false;
  return typeof value.data.email_id === "string";
}

function plainBody(payload: InboundEmailPayload): string {
  return (
    payload.text?.trim() ||
    payload.html?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() ||
    ""
  );
}

function headersToList(headers: Record<string, string>): { name: string; value: string }[] {
  return Object.entries(headers).map(([name, value]) => ({ name, value }));
}

function localReplyAlreadyRecorded(relationshipId: string, resendEmailId: string): boolean {
  return getLocalTimelineSync(relationshipId).some(
    (event) => event.type === "email_received" && event.meta?.resend_email_id === resendEmailId,
  );
}

async function applyLocalOverlays(opts: {
  relationshipId: string;
  salesStage: SalesStage;
  previousSalesStage: SalesStage;
  salesStageChanged: boolean;
  subject: string;
  body: string;
  authorName: string;
  occurredAt: string;
  matchMethod: InboundMatchMethod;
  resendEmailId?: string;
  communicationId?: string;
  timelineEventId?: string;
  stageEventId?: string;
}) {
  if (opts.resendEmailId && localReplyAlreadyRecorded(opts.relationshipId, opts.resendEmailId)) {
    return { communicationId: opts.communicationId ?? "", timelineEventId: opts.timelineEventId ?? "" };
  }

  await appendRelationshipPatch({
    relationshipId: opts.relationshipId,
    salesStage: opts.salesStage,
    updatedAt: opts.occurredAt,
  });

  const commId = opts.communicationId ?? newId("com");
  const evtId = opts.timelineEventId ?? newId("evt");

  await appendLocalCommunication({
    id: commId,
    relationshipId: opts.relationshipId,
    channel: "email",
    subject: opts.subject,
    body: opts.body,
    direction: "inbound",
    occurredAt: opts.occurredAt,
    authorName: opts.authorName,
  });

  await appendLocalTimeline({
    id: evtId,
    relationshipId: opts.relationshipId,
    type: "email_received",
    title: "Inbound email received",
    body: opts.body.replace(/\s+/g, " ").trim().slice(0, 180),
    occurredAt: opts.occurredAt,
    meta: {
      match_method: opts.matchMethod,
      sales_stage: opts.salesStage,
      previous_sales_stage: opts.previousSalesStage,
      ...(opts.resendEmailId ? { resend_email_id: opts.resendEmailId } : {}),
    },
  });

  if (opts.salesStageChanged) {
    await appendLocalTimeline({
      id: opts.stageEventId ?? newId("evt"),
      relationshipId: opts.relationshipId,
      type: "status_changed",
      title: "Sales stage updated",
      body: `Sales stage → ${opts.salesStage.replace(/_/g, " ")} (inbound reply)`,
      occurredAt: opts.occurredAt,
      meta: {
        sales_stage: opts.salesStage,
        previous_sales_stage: opts.previousSalesStage,
        trigger: "inbound_reply",
      },
    });
  }

  return { communicationId: commId, timelineEventId: evtId };
}

export async function processCrmInboundEmail(input: {
  rawBody: string;
  headers: SvixHeaderSource;
  secret?: string | null;
  dryRun?: boolean;
  inboundAddress?: string | null;
  retrieve?: (emailId: string) => Promise<ReceivedEmailRetrieval>;
  exitSequences?: (relationshipId: string) => Promise<unknown>;
}): Promise<CrmInboundResponse> {
  if (!authorizeInboundWebhook(input.rawBody, input.headers, input.secret)) {
    return { status: 401, body: { error: "Unauthorized." } };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody);
  } catch {
    return { status: 400, body: { error: "Invalid JSON." } };
  }

  if (isRecord(parsed) && typeof parsed.type === "string" && parsed.type !== "email.received") {
    return { status: 200, body: { ok: true } };
  }

  const retrieve = input.retrieve ?? retrieveReceivedEmail;
  const exitSequences = input.exitSequences ?? ((relationshipId: string) =>
    exitActiveEnrollmentsForRelationship(relationshipId, "exited_reply"));

  let payload: InboundEmailPayload;
  let resendEmailId: string | null = null;

  if (isRecord(parsed) && parsed.type === "email.received") {
    if (!isResendReceivedEvent(parsed)) {
      return { status: 400, body: { error: "Malformed email.received event." } };
    }
    const addresses = [
      ...stringList(parsed.data.to),
      ...stringList(parsed.data.cc),
      ...stringList(parsed.data.received_for),
    ];
    const envGuard = inboundEventTargetsEnvironment({
      to: stringList(parsed.data.to),
      cc: stringList(parsed.data.cc),
      receivedFor: stringList(parsed.data.received_for),
      inboundAddress: input.inboundAddress,
    });
    if (!envGuard.ok) {
      return { status: 200, body: { ok: true, skipped: envGuard.reason } };
    }

    // The webhook does not run the app layout, so the process-local CRM
    // snapshot is empty until warmed. A cold task would otherwise treat
    // every relationship+ address as unknown and drop the reply with 200.
    await warmLiveStore();

    const subId = extractRelationshipIdFromAddresses(addresses);
    if (subId && !getRelationship(subId)) {
      return { status: 200, body: { ok: true, matched: false } };
    }

    const retrieved = await retrieve(parsed.data.email_id);
    if (!retrieved.ok) {
      if (retrieved.retryable) {
        return { status: 503, body: { error: "Could not retrieve the received email." } };
      }
      return { status: 200, body: { ok: true, skipped: "receiving_unavailable" } };
    }

    const text = retrieved.content.text.trim();
    const html = retrieved.content.html.trim();
    const from = parsed.data.from ?? "";
    if (!parseFromEmail(from).email || (!text && !html)) {
      return { status: 200, body: { ok: true, skipped: "missing_from_or_body" } };
    }

    payload = {
      from,
      to: addresses,
      cc: stringList(parsed.data.cc),
      subject: parsed.data.subject,
      text: text || html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
      html,
      headers: headersToList(retrieved.content.headers),
    };
    resendEmailId = parsed.data.email_id;
  } else if (isRecord(parsed)) {
    payload = {
      from: typeof parsed.from === "string" ? parsed.from : "",
      to: stringList(parsed.to),
      cc: stringList(parsed.cc),
      subject: typeof parsed.subject === "string" ? parsed.subject : undefined,
      text: typeof parsed.text === "string" ? parsed.text : undefined,
      html: typeof parsed.html === "string" ? parsed.html : undefined,
    };
    const envGuard = inboundEventTargetsEnvironment({
      to: payload.to,
      cc: payload.cc,
      inboundAddress: input.inboundAddress,
    });
    if (!envGuard.ok) {
      return { status: 200, body: { ok: true, skipped: envGuard.reason } };
    }
    if (!parseFromEmail(payload.from).email || !plainBody(payload)) {
      return { status: 200, body: { ok: true, skipped: "missing_from_or_body" } };
    }
  } else {
    return { status: 400, body: { error: "Invalid JSON." } };
  }

  const liveMatch = await matchRelationshipForInboundReply(payload);
  const subId = extractRelationshipIdFromAddresses([...(payload.to ?? []), ...(payload.cc ?? [])]);
  const relationshipId =
    subId && liveMatch?.relationshipId !== subId ? null : (liveMatch?.relationshipId ?? null);
  const matchMethod: InboundMatchMethod = liveMatch?.method ?? "subaddress";

  if (!relationshipId || !getRelationship(relationshipId)) {
    return { status: 200, body: { ok: true, matched: false } };
  }

  const workspaceRel = getRelationship(relationshipId)!;
  const previousSalesStage = deriveSalesStage(workspaceRel);
  const nextSalesStage = promoteSalesStage(workspaceRel.salesStage, "responded");
  const { email: fromEmail, name: fromName } = parseFromEmail(payload.from ?? "");
  const body = plainBody(payload);
  const subject = payload.subject?.trim() || "(no subject)";
  const authorName = fromName ?? fromEmail;
  const occurredAt = new Date().toISOString();

  if (input.dryRun) {
    return {
      status: 200,
      body: {
        ok: true,
        matched: true,
        dryRun: true,
        relationshipId,
        matchMethod,
        salesStage: nextSalesStage,
        previousSalesStage,
        salesStageChanged: nextSalesStage !== previousSalesStage,
      },
    };
  }

  try {
    await ensureProgram3Data();
    const recorded = await recordInboundEmailReply(relationshipId, payload, {
      matchMethod,
      providerMessageId: resendEmailId,
    });
    if (!recorded) {
      return { status: 500, body: { error: "Failed to record the reply." } };
    }

    const salesStageChanged = recorded.duplicate ? false : recorded.salesStageChanged;
    const local = await applyLocalOverlays({
      relationshipId,
      salesStage: recorded.salesStage,
      previousSalesStage: recorded.previousSalesStage,
      salesStageChanged,
      subject: recorded.communication.subject ?? subject,
      body: recorded.communication.body ?? body,
      authorName: recorded.communication.authorName ?? authorName,
      occurredAt: recorded.communication.occurredAt ?? occurredAt,
      matchMethod,
      resendEmailId: resendEmailId ?? undefined,
      communicationId: recorded.communication.id,
      timelineEventId: recorded.timelineEvent.id,
      stageEventId: recorded.stageEvent?.id,
    });

    await exitSequences(relationshipId);

    return {
      status: 200,
      body: {
        ok: true,
        matched: true,
        dryRun: false,
        duplicate: recorded.duplicate,
        relationshipId,
        matchMethod,
        salesStage: recorded.salesStage,
        previousSalesStage: recorded.previousSalesStage,
        salesStageChanged,
        communicationId: local.communicationId,
        timelineEventId: local.timelineEventId,
        liveRecorded: true,
      },
    };
  } catch (error) {
    console.error(
      "[workspace inbound] failed:",
      error instanceof Error ? error.message : error,
    );
    return { status: 500, body: { error: "Failed to record the reply." } };
  }
}
