/**
 * Shared plumbing for Resend's inbound-email webhook model, used by both
 * app/api/leads/email-intake/route.ts (new-lead origination) and
 * app/api/messaging/inbound/route.ts (reply-threading) — the two routes
 * are deliberately separate systems (see each route's own doc comment for
 * why), but they consume the identical Resend webhook envelope, signature
 * scheme, and body-retrieval call, so that part lives here once.
 *
 * Verified directly against Resend's own current docs (2026-08):
 *
 * - The `email.received` webhook payload is metadata only — no body, no
 *   headers, no attachments. Shape: {type, created_at, data: {email_id,
 *   from, to, subject, cc, bcc, received_for, message_id, attachments}}.
 * - The actual text/html body and raw headers require a follow-up
 *   GET /emails/receiving/{email_id} call (Bearer auth). Its `headers`
 *   field is a lowercase-keyed object map (e.g. {"in-reply-to": "..."}),
 *   not an array — a real mismatch from what earlier code here assumed.
 * - Signatures are Svix-based (svix-id / svix-timestamp / svix-signature
 *   headers), not a query-string secret. signedContent =
 *   "{svix-id}.{svix-timestamp}.{rawBody}"; secret is the base64 portion
 *   after stripping "whsec_"; signature is base64(HMAC-SHA256(secret,
 *   signedContent)); svix-signature may carry multiple space-separated
 *   "v1,<sig>" candidates for key rotation — any match is valid.
 *
 * Implemented directly with node:crypto rather than the svix package, and
 * with a raw fetch() rather than the resend SDK — matching this
 * codebase's existing pattern (shared/email/client.ts never uses either).
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export type ResendInboundWebhookEvent = {
  type: string;
  created_at: string;
  data: {
    email_id: string;
    from: string;
    to: string[];
    subject?: string;
    message_id?: string;
    cc?: string[];
    bcc?: string[];
    received_for?: string[];
  };
};

export type SvixHeaders = {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
};

export function verifySvixSignature(rawBody: string, headers: SvixHeaders, secret: string): boolean {
  if (!headers.id || !headers.timestamp || !headers.signature) return false;
  const secretBytes = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signedContent = `${headers.id}.${headers.timestamp}.${rawBody}`;
  const expected = createHmac("sha256", secretBytes).update(signedContent).digest("base64");
  const candidates = headers.signature.split(" ").map((c) => c.split(",")[1]).filter(Boolean);
  return candidates.some((candidate) => {
    try {
      const a = Buffer.from(expected);
      const b = Buffer.from(candidate);
      return a.length === b.length && timingSafeEqual(a, b);
    } catch {
      return false;
    }
  });
}

/**
 * Resend issues a distinct Signing Secret per webhook endpoint. Venue Email
 * Intake, venue messaging reply-threading, and (optionally) Workspace CRM
 * inbound each get their own webhook — store them comma-separated in
 * RESEND_WEBHOOK_SECRET so one ECS secret can authorize all of them.
 */
export function parseResendWebhookSecrets(raw: string | undefined | null): string[] {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return [];
  return trimmed.split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Fail-closed: when RESEND_WEBHOOK_SECRET is unset/empty, returns false so
 * unsigned inbound webhooks are rejected. When one or more secrets are
 * configured, any listed secret may match (comma-separated rotation).
 *
 * Local/dev callers that intentionally need an open path must pass an
 * explicit test secret into verification — never rely on an empty env.
 */
export function verifyResendWebhookSecrets(
  rawBody: string,
  headers: SvixHeaders,
  rawSecretEnv: string | undefined | null = process.env.RESEND_WEBHOOK_SECRET,
): boolean {
  const secrets = parseResendWebhookSecrets(rawSecretEnv);
  if (secrets.length === 0) return false;
  return secrets.some((secret) => verifySvixSignature(rawBody, headers, secret));
}

export type ReceivedEmailContent = {
  text: string;
  html: string;
  /** Lowercase header name -> value, per Resend's actual response shape. */
  headers: Record<string, string>;
};

export type ReceivedEmailRetrieval =
  | { ok: true; content: ReceivedEmailContent }
  | { ok: false; retryable: boolean; status: number | null };

/** 408/429/5xx and network failures can succeed on a later attempt. Other HTTP errors will not. */
export function receivedEmailFailureIsRetryable(status: number | null): boolean {
  if (status == null) return true;
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Fetches the received email. `retryable` is true for transport and 5xx failures
 * so callers can return a non-2xx webhook response and let Resend try again.
 */
export async function retrieveReceivedEmail(emailId: string): Promise<ReceivedEmailRetrieval> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey || !emailId.trim()) {
    return { ok: false, retryable: true, status: null };
  }
  try {
    const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) {
      console.warn("Resend inbound: could not retrieve received email content:", res.status);
      return { ok: false, retryable: receivedEmailFailureIsRetryable(res.status), status: res.status };
    }
    const data = (await res.json()) as { text?: string | null; html?: string | null; headers?: Record<string, string> };
    return {
      ok: true,
      content: { text: data.text ?? "", html: data.html ?? "", headers: data.headers ?? {} },
    };
  } catch (err) {
    console.warn("Resend inbound: retrieve request failed:", err instanceof Error ? err.message : err);
    return { ok: false, retryable: true, status: null };
  }
}

/** Fetches the actual body/headers for a received email — never present in the webhook payload itself. */
export async function fetchReceivedEmailContent(emailId: string): Promise<ReceivedEmailContent | null> {
  const result = await retrieveReceivedEmail(emailId);
  return result.ok ? result.content : null;
}

export function findHeaderValue(headers: Record<string, string>, name: string): string | null {
  return headers[name.toLowerCase()] ?? null;
}

export function htmlToText(html: string): string {
  return html.replace(/<[^>]+>/g, "");
}
