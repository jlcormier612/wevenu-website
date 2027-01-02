/**
 * POST /api/leads/email-intake
 *
 * The Email Intake Engine — a generic Source Adapter into the Lead Intake
 * pipeline (lib/lead-intake/pipeline.ts). Deliberately separate from
 * app/api/messaging/inbound/route.ts: that route is reply-matching only
 * (an inbound email always maps to an *existing* lead/client and can never
 * originate a new one, by design) — this route is the opposite, and only
 * ever originates new Leads.
 *
 * Setup (external, per venue): a venue forwards inquiry-notification
 * emails (from The Knot, WeddingWire, their own inbox — anything that
 * emails a new-inquiry notification) to leads+{lead_email_key}@{inbound
 * domain}, the same Resend inbound infrastructure and subaddressing
 * convention already used for reply-threading.
 *
 * Resend's real email.received webhook payload (verified against Resend's
 * own current docs, 2026-08): {type, created_at, data: {email_id, from,
 * to, subject, cc, bcc, received_for, message_id, attachments}}. Resend's
 * own docs state plainly: "Webhooks do not include the email body,
 * headers, or attachments, only their metadata." The actual text/html
 * body requires a follow-up GET /emails/receiving/{email_id} call
 * (fetchReceivedEmailContent below).
 *
 * Signature verification and the Retrieve-API body fetch are shared with
 * app/api/messaging/inbound/route.ts (the other consumer of this same
 * Resend webhook model) via lib/resend/inbound-webhook.ts — see that
 * module's doc comment for the verified details of both.
 *
 * The parser (lib/lead-intake/email-extract.ts) is generic — it extracts
 * "an inquiry" from whatever arrives, with no per-marketplace detection
 * logic. Marketplace attribution (lib/lead-intake/marketplace-attribution.ts)
 * is separate from parsing: unknown stays email_parsed_generic; a
 * marketplace key is written only when evidence is trustworthy. Extracted
 * leads get a confidence score; low-confidence ones still create immediately
 * (same Lead object, same visibility as every other source) but the pipeline
 * holds Automation until a coordinator confirms the details (see pipeline.ts's
 * LOW_CONFIDENCE_THRESHOLD).
 */

import { type NextRequest, NextResponse } from "next/server";

import { createAdminClient } from "@/integrations/supabase/admin";
import { extractInquiryFromEmail } from "@/lib/lead-intake/email-extract";
import {
  buildEmailIntakeSourceData,
  classifyMarketplaceAttribution,
  emailIntakeLeadSourceKey,
} from "@/lib/lead-intake/marketplace-attribution";
import { classifyGmailForwardingVerification } from "@/lib/lead-intake/gmail-forwarding-verification";
import { persistGmailForwardingVerification } from "@/lib/lead-intake/gmail-forwarding-verification-store";
import { ingestLead } from "@/lib/lead-intake/pipeline";
import { logIntakeAttempt, markIntakeAttempt } from "@/lib/lead-intake/attempt-log";
import {
  fetchReceivedEmailContent,
  htmlToText,
  verifyResendWebhookSecrets,
  type ResendInboundWebhookEvent,
} from "@/lib/resend/inbound-webhook";
import { inboundEventTargetsEnvironment } from "@shared/email/inbound-env-guard";

function extractLeadEmailKey(toAddresses: string[]): string | null {
  for (const addr of toAddresses) {
    const match = addr.match(/leads\+([a-f0-9]+)@/);
    if (match) return match[1];
  }
  return null;
}

export async function POST(request: NextRequest) {
  // Svix verification needs the exact raw body — parsing first would break it.
  const rawBody = await request.text();

  if (!verifyResendWebhookSecrets(rawBody, {
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
  })) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let event: ResendInboundWebhookEvent;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  if (event.type !== "email.received" || !event.data) {
    // Not an inbound-email event — acknowledge and ignore rather than error.
    return NextResponse.json({ ok: true });
  }

  // Fail-closed unless this deployment's inbound domain matches the event.
  // Separate webhook signing secrets alone do not isolate shared domains.
  const envGuard = inboundEventTargetsEnvironment({
    to: event.data.to,
    receivedFor: event.data.received_for,
    cc: event.data.cc,
  });
  if (!envGuard.ok) {
    console.warn("Email intake env routing reject:", envGuard.reason);
    return NextResponse.json({ ok: true, skipped: envGuard.reason });
  }

  const { email_id, from, to, subject } = event.data;
  const admin = createAdminClient();
  const leadEmailKey = extractLeadEmailKey(to ?? []);

  if (!leadEmailKey) {
    // No recognizable subaddress — nothing to log against a venue. Same
    // "unknown sender, log and skip" posture as the reply-matching webhook.
    console.warn("Email intake: no lead_email_key found in To addresses:", to);
    return NextResponse.json({ ok: true });
  }

  const { data: venueRows } = await admin.rpc("get_venue_by_lead_email_key", { p_key: leadEmailKey });
  const venue = venueRows?.[0] as { id: string; name: string } | undefined;

  const content = await fetchReceivedEmailContent(email_id);
  const body = content?.text || (content?.html ? htmlToText(content.html) : "") || "";
  const headers = content?.headers ?? null;
  const attribution = classifyMarketplaceAttribution({
    from,
    subject,
    headers,
    body,
  });
  const leadSource = emailIntakeLeadSourceKey(attribution);
  const rawPayload = {
    type: event.type,
    email_id,
    from,
    to,
    subject,
    message_id: event.data.message_id ?? null,
    contentRetrieved: Boolean(content),
    inbound_headers: buildEmailIntakeSourceData({
      attribution,
      emailId: email_id,
      from,
      subject,
      headers,
    }).inbound_headers,
    ingestion_method: attribution.ingestionMethod,
    marketplace_source: attribution.marketplaceSource,
  };

  if (venue) {
    const { venueIsClosed } = await import("@/lib/venue/closed-venue");
    if (await venueIsClosed(venue.id)) {
      return NextResponse.json({ ok: true });
    }
  }

  if (!venue) {
    // A stale or guessed key — still worth a durable record, venue_id null.
    await logIntakeAttempt(admin, {
      venueId: null, source: leadSource, trustTier: "email_parsed",
      rawPayload, normalizedPayload: {
        firstName: "", lastName: "", email: null, phone: null, partnerFirstName: null, partnerLastName: null,
        partnerEmail: null, eventType: null, eventDate: null, endDate: null, guestCount: null,
        estimatedBudget: null, inquiryMessage: null, inquiryDate: null, confidenceScore: null, sourceData: {},
      },
    });
    return NextResponse.json({ ok: true });
  }

  // Gmail forwarding-address verification — never extract as an inquiry / create a lead.
  const gmailVerification = classifyGmailForwardingVerification({
    from,
    subject,
    body,
    html: content?.html ?? "",
    headers,
  });
  if (gmailVerification) {
    const logged = await logIntakeAttempt(admin, {
      venueId: venue.id,
      source: leadSource,
      trustTier: "email_parsed",
      rawPayload: {
        ...rawPayload,
        gmail_forwarding_verification: true,
        // Never persist confirmation URL/code on the attempt payload.
      },
      normalizedPayload: {
        firstName: "", lastName: "", email: null, phone: null, partnerFirstName: null, partnerLastName: null,
        partnerEmail: null, eventType: null, eventDate: null, endDate: null, guestCount: null,
        estimatedBudget: null, inquiryMessage: null, inquiryDate: null, confidenceScore: null, sourceData: {
          gmail_forwarding_verification: true,
        },
      },
      externalRef: email_id,
    });
    const attemptId = logged.status === "inserted" ? logged.id : null;
    await persistGmailForwardingVerification(admin, {
      venueId: venue.id,
      classified: gmailVerification,
      emailId: email_id,
      intakeAttemptId: attemptId,
    });
    await markIntakeAttempt(admin, attemptId, {
      status: "accepted",
      errorMessage: "gmail_forwarding_verification",
    });
    return NextResponse.json({ ok: true, gmail_forwarding_verification: true });
  }

  const extraction = await extractInquiryFromEmail(subject ?? "", body);

  if (!extraction.ok) {
    const logged = await logIntakeAttempt(admin, {
      venueId: venue.id, source: leadSource, trustTier: "email_parsed",
      rawPayload, normalizedPayload: {
        firstName: "", lastName: "", email: null, phone: null, partnerFirstName: null, partnerLastName: null,
        partnerEmail: null, eventType: null, eventDate: null, endDate: null, guestCount: null,
        estimatedBudget: null, inquiryMessage: null, inquiryDate: null, confidenceScore: null, sourceData: {},
      },
    });
    await markIntakeAttempt(admin, logged.status === "inserted" ? logged.id : null, { status: "rejected_invalid", errorMessage: extraction.message });
    return NextResponse.json({ ok: true });
  }

  const input = {
    ...extraction.input,
    sourceData: buildEmailIntakeSourceData({
      attribution,
      emailId: email_id,
      from,
      subject,
      headers,
      extractedSubject: subject ?? null,
      priorSourceData: extraction.input.sourceData ?? null,
    }),
  };

  const outcome = await ingestLead({
    supabase: admin,
    venueId: venue.id,
    source: leadSource,
    trustTier: "email_parsed",
    rawPayload,
    externalRef: email_id,
    input,
    create: async (normalized) => {
      const { data, error } = await admin.rpc("ingest_lead", {
        p_venue_id: venue.id,
        p_source: leadSource,
        p_input: {
          firstName: normalized.firstName,
          lastName: normalized.lastName,
          email: normalized.email,
          phone: normalized.phone,
          partnerFirstName: normalized.partnerFirstName,
          partnerLastName: normalized.partnerLastName,
          partnerEmail: normalized.partnerEmail,
          eventType: normalized.eventType,
          eventDate: normalized.eventDate,
          guestCount: normalized.guestCount,
          inquiryMessage: normalized.inquiryMessage,
          inquiryMessageOrigin: "customer",
          sourceData: normalized.sourceData,
          confidenceScore: normalized.confidenceScore,
        },
      });
      if (error || !data?.ok) return { ok: false, error: data?.error ?? error?.message ?? "Could not create lead from this email." };
      return {
        ok: true,
        leadId: data.leadId as string,
        relationshipId: data.relationshipId as string,
        isReturningRelationship: data.isReturningRelationship === true,
      };
    },
  });

  if (!outcome.ok) {
    console.warn("Email intake: lead creation failed:", outcome.error);
  }

  return NextResponse.json({ ok: true });
}
