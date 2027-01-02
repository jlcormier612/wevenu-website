/**
 * SMS sending — Twilio ISV subaccount model.
 *
 * Outbound resolution: venueId → venue_twilio_accounts → Secrets Manager
 * credentials → Messaging Service. Uses API Key SID + secret for REST.
 * Does not fall back to a global parent Messaging Service for customer sends.
 *
 * See lib/communication/mode.ts for COMMUNICATION_MODE.
 */

import { translateSmsFailure } from "@/lib/communication/failure-messages";
import { getCommunicationMode, sandboxPhoneRecipient } from "@/lib/communication/mode";
import { resolveVenueTwilioForSend } from "@/lib/sms/venue-twilio-resolve";
import { twilioRestBasicAuth } from "@/lib/sms/venue-twilio-secrets";
import { isVenueMessagingBlocked, VENUE_MESSAGES_BLOCKED } from "@shared/email/venue-message-block";

export type SmsPayload = {
  to: string;      // E.164 format, e.g. "+16155551234"
  body: string;
  /** Publicly fetchable MediaUrl values (Twilio GETs these). Max 10; total ≤ 5MB. */
  mediaUrls?: string[];
  /**
   * Venue scope for Twilio account resolution and communication_permissions.
   * Required for every customer/relationship send so callers cannot bypass.
   */
  venueId: string;
  /**
   * Only for Communication Health self-test to the venue's own number.
   * Never set this for lead/client/vendor outbound SMS/MMS.
   */
  skipPermissionCheck?: boolean;
  /**
   * Ordinary outbound (default) requires opted_in.
   * sms_consent_request may send while not_opted_in so the venue can ask
   * the contact to reply START — still blocked when opted_out / provider_blocked.
   * Does not grant permission by itself.
   */
  purpose?: "outbound" | "sms_consent_request";
};

export type SmsSendResult =
  | {
      ok: true;
      providerId: string;
      providerAccountSid: string;
      sandboxRedirectedFrom?: string;
    }
  | { ok: false; message: string };

const NOT_CONFIGURED =
  "Texting isn’t set up yet for your venue. Enable it in Settings → Communications.";

export async function isSmsConfigured(venueId: string): Promise<boolean> {
  if (!venueId?.trim()) return false;
  const resolved = await resolveVenueTwilioForSend(venueId);
  return resolved.ok;
}

/** Optional SMS consent UI — true before send-ready when a sender number exists. */
export async function isSmsConsentOfferAvailable(venueId: string): Promise<boolean> {
  if (!venueId?.trim()) return false;
  const { isVenueSmsConsentOfferAvailable } = await import("@/lib/sms/venue-twilio-resolve");
  return isVenueSmsConsentOfferAvailable(venueId);
}

export async function sendSms(payload: SmsPayload): Promise<SmsSendResult> {
  const mode = getCommunicationMode();
  if (mode === "disabled") {
    return { ok: false, message: "Sending is turned off in this environment." };
  }

  if (!payload.venueId?.trim()) {
    return { ok: false, message: "Texting isn't available — missing venue context." };
  }

  if (await isVenueMessagingBlocked(payload.venueId)) {
    return { ok: false, message: VENUE_MESSAGES_BLOCKED };
  }
  const { venueIsClosed } = await import("@/lib/venue/closed-venue");
  const { CLOSED_VENUE_SEND_MESSAGE } = await import("@/lib/venue/closed-public-intake");
  if (await venueIsClosed(payload.venueId)) {
    return { ok: false, message: CLOSED_VENUE_SEND_MESSAGE };
  }

  const resolved = await resolveVenueTwilioForSend(payload.venueId);
  if (!resolved.ok) {
    return { ok: false, message: NOT_CONFIGURED };
  }

  const { account, secret } = resolved.ctx;
  const messagingServiceSid = account.messagingServiceSid;

  if (!payload.to.trim()) {
    return { ok: false, message: "No phone number on file to text." };
  }
  const mediaUrls = (payload.mediaUrls ?? []).map((u) => u.trim()).filter(Boolean);
  if (!payload.body.trim() && mediaUrls.length === 0) {
    return { ok: false, message: "A text needs a message or at least one photo/file." };
  }
  if (mediaUrls.length > 10) {
    return { ok: false, message: "Text messages can include at most 10 files." };
  }

  // Hard stop for opted_out / provider_blocked at the Twilio boundary so no
  // automation, retry, or API path can bypass Inbox/scheduled checks.
  // Ordinary SMS still requires opted_in; sms_consent_request is the only
  // not_opted_in exception (solicitation that still requires START).
  if (!payload.skipPermissionCheck) {
    const { createAdminClient } = await import("@/integrations/supabase/admin");
    const { assertChannelAllowed } = await import("@/lib/communication/permissions");
    const allowed = await assertChannelAllowed(createAdminClient(), {
      venueId: payload.venueId,
      channel: "sms",
      rawAddress: payload.to,
      purpose: payload.purpose === "sms_consent_request" ? "sms_consent_request" : "outbound",
    });
    if (!allowed.ok) return { ok: false, message: allowed.message };
  }

  let recipient = payload.to;
  let sandboxRedirectedFrom: string | undefined;
  if (mode === "sandbox") {
    const sandboxTo = sandboxPhoneRecipient();
    if (!sandboxTo) {
      return {
        ok: false,
        message: "This environment isn't ready to send — the message was not delivered to a real recipient.",
      };
    }
    sandboxRedirectedFrom = payload.to;
    recipient = sandboxTo;
  }

  const params = new URLSearchParams({
    To: recipient,
    Body: payload.body,
    MessagingServiceSid: messagingServiceSid,
  });
  for (const url of mediaUrls) params.append("MediaUrl", url);

  // Communication Trust Experience — without this, Twilio has nothing to
  // call back to, so a "sent" text can never be told apart from one that
  // silently failed at the carrier. See app/api/messaging/sms-status/route.ts.
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) params.set("StatusCallback", `${appUrl}/api/messaging/sms-status`);

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${account.twilioAccountSid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${twilioRestBasicAuth(secret)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    },
  );

  const data = await res.json().catch(() => null) as { sid?: string; message?: string; code?: number } | null;
  if (!res.ok) {
    const providerMessage = data?.message ?? `Text send failed (${res.status}).`;
    console.error("SMS provider send failed", {
      httpStatus: res.status,
      providerCode: data?.code ?? null,
      providerMessage,
      accountSid: account.twilioAccountSid,
      venueId: payload.venueId,
    });
    const translated = translateSmsFailure(`${data?.code ?? ""} ${providerMessage}`);
    const genericDelivery = "Your message couldn't be delivered.";
    return {
      ok: false,
      message:
        translated === genericDelivery
          ? "Your message couldn’t be sent. Please try again."
          : translated,
    };
  }
  return {
    ok: true,
    providerId: data?.sid ?? "",
    providerAccountSid: account.twilioAccountSid,
    sandboxRedirectedFrom,
  };
}
