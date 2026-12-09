/**
 * Resend received-email retrieval.
 *
 * email.received webhooks carry metadata only. Callers load the body with
 * GET /emails/receiving/{email_id}. Venue Inbox keeps its wrapper in
 * lib/resend/inbound-webhook.ts; Workspace CRM imports this module directly.
 */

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
